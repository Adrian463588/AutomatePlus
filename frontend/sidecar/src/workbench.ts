import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, stat, symlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium, type Browser, type Route } from 'playwright';
import { GeneratorFactory } from '@automate-plus/generators';
import { isSecretRef, validateSessionIR, type SessionIR } from '@automate-plus/ir-schema';
import { ELEMENT_SNAPSHOT_SCRIPT, extractElementLocators, PlaywrightCdpBrowserTransport, WebRecorder, type BrowserElementSnapshot } from '@automate-plus/recorder-web';
import { K6StressRunner } from '@automate-plus/stress-engine';
import { authorizeLoadSession, authorizeTarget, loadWorkload, webOrigin } from './workbench-policy.js';

interface Operation {
  kind: 'record' | 'web' | 'k6';
  session: unknown;
  framework?: string;
  language?: string;
  options?: Record<string, unknown>;
}

const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
const browserExecutable = process.env.AUTOMATEPLUS_BROWSER_EXECUTABLE;
const online = process.env.AUTOMATEPLUS_ONLINE_E2E === '1';
const work = process.cwd();
const launchArgs = ['--disable-background-networking', '--disable-component-update', '--disable-sync'];
const send = (type: string, data: unknown) => process.stdout.write(JSON.stringify({ protocolVersion: '1.0', type, data }) + '\n');
const start = performance.now();
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);
const log = (message: string) => send('log', { message: message.slice(0, 1024) });

const playwrightReceiptReporter = `
const { writeFileSync } = require('node:fs');
const actionIds = new Set(JSON.parse(process.env.AUTOMATEPLUS_ACTION_IDS));
module.exports = class {
  receipt = { expected: 0, unexpected: 0, passedSteps: 0, failedSteps: 0, actions: [] };
  onTestEnd(_test, result) {
    if (result.status === 'passed') this.receipt.expected++;
    else this.receipt.unexpected++;
    const visit = (steps) => {
      for (const step of steps) {
        if (step.category === 'test.step' && actionIds.has(step.title)) {
          if (step.error) this.receipt.failedSteps++;
          else this.receipt.passedSteps++;
          this.receipt.actions.push({ id: step.title, durationMs: step.duration, status: step.error ? 'failed' : 'passed' });
        }
        visit(step.steps);
      }
    };
    visit(result.steps);
  }
  onEnd() {
    writeFileSync(process.env.AUTOMATEPLUS_RECEIPT_PATH, JSON.stringify(this.receipt), { flag: 'wx' });
  }
};
`;

async function handleRoute(route: Route, origin: string): Promise<void> {
  if (new URL(route.request().url()).origin !== origin) {
    await route.abort();
    return;
  }
  try {
    const response = await route.fetch({ maxRedirects: 0, timeout: 15_000 });
    const location = response.headers().location;
    if (response.status() >= 300 && response.status() < 400 && location) {
      await route.abort();
      return;
    }
    await route.fulfill({ response });
  } catch {
    await route.abort().catch(() => undefined);
  }
}

async function record(session: SessionIR, headless: boolean) {
  if (!browserExecutable) throw new Error('Verified Chromium executable is unavailable.');
  const targetUrl = session.targetConfig.startUrl!;
  const origin = authorizeTarget(targetUrl, 'web', online);
  let browser: Browser | undefined;
  let actionCount = 0;
  let explicitlyStopped = false;
  let reachedCaptureLimit = false;
  const recorder = new WebRecorder(new PlaywrightCdpBrowserTransport(async () => ({
    chromium: {
      launch: async () => {
        browser = await chromium.launch({ executablePath: browserExecutable, headless, args: launchArgs });
        browser.on('disconnected', () => input.close());
        const context = await browser.newContext({ viewport: session.targetConfig.viewport, serviceWorkers: 'block' });
        await context.route('**/*', (route) => handleRoute(route, origin));
        await context.routeWebSocket('**/*', (ws) => ws.close());
        await context.newPage();
        return browser;
      },
      connectOverCDP: async () => { throw new Error('This operation owns its browser.'); },
    },
  })));
  try {
    await recorder.start({ targetUrl }, (action) => {
      if (actionCount >= 500) {
        reachedCaptureLimit = true;
        input.close();
        return;
      }
      actionCount++;
      send('action', action);
    });
    send('ready', { browserVersion: browser?.version() });
    for await (const line of input) {
      if (line === 'stop') {
        explicitlyStopped = true;
        break;
      }
      if (line !== 'inspect' || !browser) continue;
      const page = browser.contexts()[0]?.pages().filter((candidate) => !candidate.isClosed()).at(-1);
      if (!page || new URL(page.url()).origin !== origin) {
        send('inspection', { elements: [] });
        continue;
      }
      const selector = 'a[href], button, input:not([type=password]), select, textarea, [role=button]';
      const snapshots = await page.evaluate<BrowserElementSnapshot[]>(
        `Array.prototype.slice.call(document.querySelectorAll(${JSON.stringify(selector)}), 0, 20).map(${ELEMENT_SNAPSHOT_SCRIPT})`,
      );
      const elements = [];
      for (const snapshot of snapshots) {
        const safe = Object.fromEntries(Object.entries(snapshot).map(([key, value]) => [key, typeof value === 'string' ? value.slice(0, 240) : value]));
        elements.push({
          tagName: safe.tagName, role: safe.role, label: safe.ariaLabel, text: safe.innerText,
          locators: extractElementLocators(safe as typeof snapshot).slice(0, 5),
        });
      }
      send('inspection', { elements });
    }
    await recorder.stop();
    const error = reachedCaptureLimit ? 'Recorder reached the 500-action capture limit.'
      : explicitlyStopped ? undefined : 'The browser connection closed before recording was stopped.';
    send('result', { status: error ? 'failed' : 'stopped', error, metrics: { capturedActions: actionCount } });
  } finally {
    await recorder.stop().catch(() => undefined);
    await browser?.close().catch(() => undefined);
  }
}

async function web(operation: Operation, session: SessionIR) {
  if (operation.framework !== 'playwright' || !['javascript', 'typescript'].includes(operation.language ?? '')) {
    throw new Error('Native Web execution currently requires Playwright JavaScript or TypeScript.');
  }
  if (!browserExecutable) throw new Error('Verified Chromium executable is unavailable.');
  const origin = webOrigin(session, online);
  const iterations = operation.options?.iterations ?? 1;
  if (typeof iterations !== 'number' || !Number.isInteger(iterations) || iterations < 1 || iterations > 10) {
    throw new Error('Native Web replay allows one to ten fresh iterations.');
  }
  const project = await GeneratorFactory.getGenerator('playwright', operation.language!).generateFullProject(session, { nativeWebOrigin: origin });
  for (const file of project.files) {
    const target = resolve(work, file.relativePath);
    if (!target.startsWith(work + sep)) throw new Error('Generator returned an out-of-workspace file.');
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, file.content, { flag: 'wx' });
  }
  const cli = require.resolve('@playwright/test/cli');
  await symlink(resolve(dirname(cli), '../..'), join(work, 'node_modules'), 'junction');
  const report = join(work, 'playwright-result.json');
  const reporter = join(work, 'native-receipt.cjs');
  await writeFile(reporter, playwrightReceiptReporter, { flag: 'wx' });
  const env = {
    ...process.env,
    AUTOMATEPLUS_ACTION_IDS: JSON.stringify(session.steps.map((step) => step.id)),
    AUTOMATEPLUS_RECEIPT_PATH: report,
    AUTOMATEPLUS_HEADED: operation.options?.headless === false ? '1' : '0',
  };
  const child = spawn(process.execPath, [cli, 'test', '--reporter', reporter, '--repeat-each', String(iterations), project.entrypoint], {
    cwd: work, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.resume();
  child.stderr.resume();
  send('ready', { framework: 'playwright', iterations });
  log('Playwright Test is running the generated project.');
  const exitCode = await new Promise<number>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code) => resolve(code ?? -1));
  });
  const observed = await boundedJson(report).catch(() => undefined);
  const passedSteps = Number(observed?.passedSteps ?? 0);
  const failedSteps = Number(observed?.failedSteps ?? 0);
  const passed = exitCode === 0 && failedSteps === 0 && observed?.expected === iterations && passedSteps === session.steps.length * iterations;
  send('result', {
    status: passed ? 'passed' : 'failed', exitCode, passedSteps, failedSteps, totalSteps: session.steps.length * iterations,
    error: passed ? undefined : 'Playwright Test did not pass every generated action.',
    metrics: { completedIterations: Number(observed?.expected ?? 0) + Number(observed?.unexpected ?? 0), passedIterations: Number(observed?.expected ?? 0) },
    artifacts: observed ? [await artifact(report)] : [],
  });
}

async function load(operation: Operation, session: SessionIR) {
  authorizeLoadSession(session);
  const spec = loadWorkload(operation.options ?? {});
  const duration = String(spec.durationSeconds) + 's';
  const firstStage = Math.floor(spec.durationSeconds / 2);
  const stages = [{ duration: String(firstStage) + 's', target: spec.executor === 'ramping-vus' ? spec.vus : spec.targetRps }, {
    duration: String(spec.durationSeconds - firstStage) + 's', target: spec.executor === 'ramping-vus' ? 1 : Math.max(1, Math.round(spec.targetRps / 2)),
  }];
  const arrival = { preAllocatedVUs: spec.preAllocatedVUs, maxVUs: spec.maxVUs, timeUnit: '1s' };
  const scenarios = {
    'constant-vus': { vus: spec.vus, duration },
    'ramping-vus': { startVUs: 1, stages },
    'constant-arrival-rate': { ...arrival, rate: spec.targetRps, duration },
    'ramping-arrival-rate': { ...arrival, startRate: 1, stages },
    'shared-iterations': { vus: spec.vus, iterations: spec.iterations, maxDuration: duration },
    'per-vu-iterations': { vus: spec.vus, iterations: spec.iterations, maxDuration: duration },
  } as const;
  const scenario = scenarios[spec.executor as keyof typeof scenarios];
  const executable = process.env.AUTOMATEPLUS_K6_EXECUTABLE;
  if (!executable) throw new Error('Verified k6 executable is unavailable.');
  const runner = new K6StressRunner(undefined, executable);
  const measured = await runner.runStressTest(session, {
    ...spec, workspaceDirectory: work, keepArtifacts: true,
    nativeScenario: { executor: spec.executor, gracefulStop: '16s', ...scenario },
  }, (event) => {
    // Log lifecycle and process metrics. Suppress raw output that can contain resolved HTTP values.
    if (event.type === 'metric') send('metric', event.data);
    if (event.type === 'state') send('ready', { framework: 'k6', executor: spec.executor });
  });
  const { actualRps, totalRequests, p50LatencyMs, p90LatencyMs, p95LatencyMs, p99LatencyMs, errorRate, durationSeconds, additionalMetrics } = measured;
  const summary = join(measured.artifactDirectory!, 'k6-summary.json');
  const exitCode = measured.processExitCode ?? -1;
  send('result', {
    status: exitCode === 0 ? 'passed' : 'failed',
    error: exitCode === 99 ? 'A required k6 threshold failed.' : undefined,
    exitCode,
    metrics: { actualRps, totalRequests, p50LatencyMs, p90LatencyMs, p95LatencyMs, p99LatencyMs, errorRate, durationSeconds, ...additionalMetrics },
    artifacts: [await artifact(summary)],
  });
}

async function boundedJson(path: string) {
  const meta = await stat(path);
  if (meta.size > 2 * 1024 * 1024) throw new Error('Native framework report exceeds the supported size.');
  return JSON.parse(await readFile(path, 'utf8'));
}

async function artifact(path: string) {
  const meta = await stat(path);
  if (meta.size > 2 * 1024 * 1024) throw new Error('Native artifact exceeds the supported size.');
  return { kind: 'framework-result', path, sha256: createHash('sha256').update(await readFile(path)).digest('hex') };
}

async function main() {
  const line = await new Promise<string>((resolve, reject) => {
    input.once('line', resolve);
    input.once('close', () => reject(new Error('Work request closed before submission.')));
  });
  const operation = JSON.parse(line) as Operation;
  const session = validateSessionIR(operation.session).data;
  if (!session || (operation.kind === 'k6' ? session.platform !== 'api' : session.platform !== 'web')) {
    throw new Error('Native operation requires a valid session of the selected platform.');
  }
  if (operation.kind !== 'record' && (!session.steps.length || session.steps.length > 100)) {
    throw new Error('Native execution supports one to one hundred saved actions per run.');
  }
  const secretKeys = new Set<string>();
  const scan = (value: unknown) => {
    if (isSecretRef(value)) secretKeys.add(value.key);
    else if (value && typeof value === 'object') Object.values(value).forEach(scan);
  };
  scan(session);
  for (const key of secretKeys) {
    if (!key.startsWith('WEB_SECRET_') || !process.env[key]) throw new Error('A required native secret reference is not available.');
  }
  if (operation.kind === 'record') await record(session, operation.options?.headless === true);
  else if (operation.kind === 'web') await web(operation, session);
  else if (operation.kind === 'k6') await load(operation, session);
  else throw new Error('Unsupported native workbench operation.');
}

void main().catch((error: unknown) => {
  const text = errorText(error);
  const safe = /^(?:Choose|Native|Verified|Use secret|A required|Load profile|Unsupported|This operation|The selected)/u.test(text);
  send('result', { status: safe ? 'blocked' : 'failed', error: safe ? text.slice(0, 600) : 'The native worker could not complete the operation.', durationMs: Math.round(performance.now() - start) });
}).finally(() => input.close());
