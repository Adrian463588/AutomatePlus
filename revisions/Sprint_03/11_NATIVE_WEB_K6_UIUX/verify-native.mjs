import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createServer as createPortListener } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { createRequest, encodeNativeIpcMessage } from '@automate-plus/contracts';
import { chromium } from 'playwright';

const exe = resolve(process.argv[2] ?? 'backend/target/release/AutomatePlus.exe');
const inputs = resolve(process.argv[3] ?? '.automateplus/sprint32-inputs');
const output = resolve('.automateplus/evidence/sprint32');
await mkdir(output, { recursive: true });
const reuse = process.env.AUTOMATEPLUS_SMOKE_REUSE_WORKSPACE;
const workspace = reuse ? resolve(reuse) : await mkdtemp(join(output, 'native-'));
assert.equal(dirname(workspace), output);
assert.ok(workspace.startsWith(join(output, 'native-')));
const project = join(workspace, 'project');
await mkdir(join(workspace, 'runtime-packs'), { recursive: true });
await mkdir(project, { recursive: true });
await mkdir(join(workspace, 'scripts'), { recursive: true });
async function copyFixtureResource(path) {
  const destination = join(workspace, path);
  try {
    await copyFile(resolve(dirname(exe), '..', path), destination);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    await copyFile(path, destination);
  }
}
await copyFixtureResource('scripts/mcp-server.mjs');
if (!reuse) await copyFixtureResource('runtime-packs/catalog.json');

const requests = {};
const connections = new Set();
const server = createServer((req, res) => {
  const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
  requests[pathname] = (requests[pathname] ?? 0) + 1;
  if (pathname === '/record' || pathname === '/web') {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(`<title>Sprint 3.2 recorder fixture</title><h1>Automation fixture</h1>
      <label for="draft">Draft</label><input id="draft" autofocus>
      <button>Save draft</button>
      <script>
        document.querySelector('input').addEventListener('change', () => fetch('/record/input', { method: 'POST' }));
        document.querySelector('button').addEventListener('click', (event) => {
          fetch('/record/click', { method: 'POST' });
          event.target.outerHTML = '<h2 id=done>Saved</h2>';
        });
      </script>`);
    return;
  }
  if (pathname === '/load/redirect') {
    res.writeHead(302, { Location: '/load/redirected' }).end();
    return;
  }
  const send = () => {
    if (pathname.includes('error')) res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json');
    res.end(pathname.includes('invalid') ? 'invalid-json' : '{"ok":true}');
  };
  if (pathname.includes('dropped') || pathname.includes('timeout')) setTimeout(send, 850);
  else send();
});
server.on('connection', (connection) => {
  connections.add(connection);
  connection.on('close', () => connections.delete(connection));
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const origin = 'http://127.0.0.1:' + server.address().port;

const listener = createPortListener();
await new Promise((done) => listener.listen(0, '127.0.0.1', done));
const port = listener.address().port;
await new Promise((done) => listener.close(done));
const cdp = 'http://127.0.0.1:' + port;
const app = spawn(exe, [], {
  cwd: dirname(exe), windowsHide: true, stdio: 'ignore',
  env: {
    ...process.env,
    AUTOMATE_PLUS_WORKSPACE: workspace,
    WEBVIEW2_USER_DATA_FOLDER: join(workspace, 'profile-' + randomUUID()),
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--disable-background-networking --no-first-run --remote-debugging-port=' + port + ' --remote-debugging-address=127.0.0.1',
  },
});
const evidence = {
  exe, exeSha256: createHash('sha256').update(await readFile(exe)).digest('hex'), workspace,
  runtimes: {}, web: {}, publicWeb: {}, load: {}, ui: {}, mcp: {},
};
const failures = [];

function codexClient(executable, args, env) {
  const process = spawn(executable, args, { env, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  const pending = new Map();
  let nextId = 0;
  const stdout = createInterface({ input: process.stdout });
  stdout.on('line', (line) => {
    try {
      const response = JSON.parse(line);
      pending.get(response.id)?.(response);
    } catch { /* Codex notifications are independent of requests */ }
  });
  const write = (message) => process.stdin.write(JSON.stringify(message) + '\n');
  return {
    request(method, params) {
      return new Promise((resolve, reject) => {
        const id = ++nextId;
        const timeout = setTimeout(() => { pending.delete(id); reject(new Error('Codex ' + method + ' timed out')); }, 55000);
        pending.set(id, (response) => { clearTimeout(timeout); pending.delete(id); resolve(response); });
        write({ id, method, params });
      });
    },
    notify(method) { write({ method }); },
    close() {
      stdout.close();
      process.stdin.end();
      process.kill();
    },
  };
}
const cases = [
  ['smoke', { executor: 'constant-vus', durationSeconds: 10, vus: 1, maxVUs: 1 }],
  ['baseline', { executor: 'constant-vus', durationSeconds: 30, vus: 5, maxVUs: 5 }],
  ['arrival', { executor: 'constant-arrival-rate', durationSeconds: 30, targetRps: 10, preAllocatedVUs: 3, maxVUs: 5 }],
  ['ramp', { executor: 'ramping-vus', durationSeconds: 12, vus: 10, maxVUs: 10 }],
  ['ramp-arrival', { executor: 'ramping-arrival-rate', durationSeconds: 6, targetRps: 5, preAllocatedVUs: 2, maxVUs: 4 }],
  ['shared', { executor: 'shared-iterations', durationSeconds: 5, vus: 2, maxVUs: 2, iterations: 4 }],
  ['per-vu', { executor: 'per-vu-iterations', durationSeconds: 5, vus: 2, maxVUs: 2, iterations: 2 }],
  ['error', { executor: 'shared-iterations', durationSeconds: 4, vus: 1, maxVUs: 1, iterations: 2 }, 'failed'],
  ['check-failure', { executor: 'shared-iterations', durationSeconds: 4, vus: 1, maxVUs: 1, iterations: 2 }, 'failed', 201],
  ['redirect', { executor: 'shared-iterations', durationSeconds: 4, vus: 1, maxVUs: 1, iterations: 2 }, 'failed'],
  ['timeout', { executor: 'shared-iterations', durationSeconds: 4, vus: 1, maxVUs: 1, iterations: 2 }, 'failed'],
  ['dropped', { executor: 'constant-arrival-rate', durationSeconds: 5, targetRps: 10, preAllocatedVUs: 1, maxVUs: 1 }],
  ['cancel', { executor: 'constant-vus', durationSeconds: 30, vus: 1, maxVUs: 1 }, 'cancelled'],
];

let browser;
try {
  let connected = false;
  for (let attempt = 0; attempt < 100 && !connected; attempt++) {
    connected = await fetch(cdp + '/json/version', { signal: AbortSignal.timeout(400) }).then((response) => response.ok).catch(() => false);
    if (!connected) await delay(180);
  }
  assert.ok(connected, 'Native WebView2 CDP unavailable');
  browser = await chromium.connectOverCDP(cdp);
  const page = browser.contexts()[0].pages()[0];
  await page.getByRole('button', { name: 'Create project', exact: true }).first().waitFor();
  await page.waitForFunction(() => typeof window.__TAURI__?.core?.invoke === 'function');
  const rpc = async (method, payload = {}) => {
    const bytes = Array.from(encodeNativeIpcMessage(createRequest(method, payload)));
    const response = await page.evaluate((encoded) => window.__TAURI__.core.invoke('automate_plus_dispatch', new Uint8Array(encoded)), bytes);
    assert.equal(response.protocolVersion, '1.0');
    if (!response.payload.ok) throw new Error(response.payload.error.message);
    return response.payload.data;
  };
  const record = (report, data) => {
    Object.assign(report, data);
    console.log(JSON.stringify(data));
  };
  const verify = async (name, execute) => {
    try { await execute(); }
    catch (error) {
      failures.push({ name, error: error instanceof Error ? error.message : String(error) });
      console.error(JSON.stringify(failures.at(-1)));
    }
  };
  const run = async (payload, onPoll) => {
    const started = performance.now();
    let result = await rpc('workbench.start', payload);
    const events = [];
    for (;;) {
      events.push(...result.events);
      await onPoll?.(result, events);
      if (!['queued', 'running'].includes(result.status)) return { ...result, events, commandDurationMs: Math.round(performance.now() - started) };
      if (performance.now() - started > 180_000) throw new Error('Native operation did not become terminal');
      await delay(225);
      result = await rpc('workbench.status', { runId: result.runId });
    }
  };
  const session = (platform, steps, startUrl) => ({
    id: randomUUID(), projectId: randomUUID(), name: 'Sprint 3.2 native ' + platform,
    platform, schemaVersion: 2, targetConfig: startUrl ? { startUrl } : {}, environmentVariables: {},
    steps: steps.map((step, index) => ({ id: randomUUID(), schemaVersion: 2, platform, stepNumber: index + 1, timeoutMs: 5000, ...step })),
  });
  const api = (name, expectedStatus = 200) => session('api', [
    { action: 'httpRequest', timeoutMs: name === 'timeout' ? 150 : 5000, apiPayload: { method: 'GET', url: origin + '/load/' + name } },
    { action: 'assertStatusCode', expectedValue: String(expectedStatus) },
  ]);
  const locator = (value) => [{ strategy: 'css', value }];
  const web = (expectedValue) => session('web', [
    { action: 'navigate', value: origin + '/web' },
    { action: 'fill', locators: locator('#draft'), value: 'Dummy transcript value' },
    { action: 'click', locators: locator('button') },
    { action: 'assertText', locators: locator('#done'), expectedValue, timeoutMs: 1500 },
  ], origin + '/web');
  const initial = await rpc('native.health');
  record(evidence.runtimes, { initial: initial.capabilities });
  if (!reuse) {
    assert.equal(initial.capabilities.k6Execution, false);
    await assert.rejects(rpc('workbench.start', { kind: 'k6', session: api('never') }), /verified|missing/i);
    assert.equal(requests['/load/never'], undefined);
  }
  await page.screenshot({ path: join(workspace, 'native-clean-launch.png') });
  const archives = [['node', 'node.zip'], ['chrome', 'chrome.zip'], ['k6', 'k6.zip']];
  if (process.argv.includes('--chromedriver')) archives.push(['chromedriver', 'chromedriver-159.0.8154.6.zip']);
  for (const [name, file] of archives) {
    if (reuse && name !== 'chromedriver' && initial.capabilities.webRecording && name !== 'k6') continue;
    if (reuse && name !== 'chromedriver' && initial.capabilities.k6Execution && name !== 'chrome') continue;
    await verify('runtime/' + name, async () => {
      const result = await rpc('runtime.import', { archivePath: join(inputs, file), licenseAccepted: true });
      record(evidence.runtimes, { [name]: result });
      assert.equal(result.status, 'Passed');
      assert.equal(result.healthEvidence.exitCode, 0);
    });
  }
  const ready = await rpc('native.health');
  record(evidence.runtimes, { ready: ready.capabilities, reasons: ready.missingPrerequisites });
  if (!ready.capabilities.webRecording) failures.push({ name: 'web/preflight', error: 'Native Web capability is blocked' });
  if (!ready.capabilities.k6Execution) failures.push({ name: 'load/preflight', error: 'Native k6 capability is blocked' });

  async function recordKeyboardInteraction() {
    const powerShell = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const command = [
      '$chrome = Get-Process chrome -ErrorAction SilentlyContinue | Where-Object {',
      "  $_.MainWindowTitle -like 'Sprint 3.2 recorder fixture*' -and $_.Path -and $_.Path.StartsWith($env:AP_FIXTURE_ROOT, [StringComparison]::OrdinalIgnoreCase)",
      '} | Select-Object -First 1',
      "if (!$chrome) { throw 'The isolated Chrome fixture window was not found.' }",
      '$keyboard = New-Object -ComObject WScript.Shell',
      "if (!$keyboard.AppActivate($chrome.Id)) { throw 'Unable to activate the isolated Chrome fixture window.' }",
      "Add-Type -MemberDefinition '[DllImport(\"user32.dll\")] public static extern IntPtr GetForegroundWindow();' -Name WindowAccess -Namespace Fixture",
      '$deadline = [Diagnostics.Stopwatch]::StartNew()',
      'while ([Fixture.WindowAccess]::GetForegroundWindow() -ne $chrome.MainWindowHandle -and $deadline.ElapsedMilliseconds -lt 3000) { Start-Sleep -Milliseconds 40 }',
      "if ([Fixture.WindowAccess]::GetForegroundWindow() -ne $chrome.MainWindowHandle) { throw 'The isolated Chrome window did not hold the keyboard focus.' }",
      '$keyboard.SendKeys("Sprint QA draft")',
      '$keyboard.SendKeys("{TAB}{ENTER}")',
    ].join('\n');
    execFileSync(powerShell, ['-NoProfile', '-NonInteractive', '-Command', command], {
      env: { ...process.env, AP_FIXTURE_ROOT: join(workspace, 'runtime-packs') + '\\' },
      windowsHide: true, stdio: 'pipe', timeout: 10000,
    });
  }

  const verifyDirectWeb = ready.capabilities.webRecording && process.env.AUTOMATEPLUS_SMOKE_DIRECT_WEB !== '0';
  if (verifyDirectWeb) await verify('recording', async () => {
    let requestedInspection = false;
    let stoppedRecord = false;
    let keyboardSucceeded = false;
    const recording = await run({ kind: 'record', session: session('web', [], origin + '/record') }, async (current, events) => {
      if (current.status === 'running' && !requestedInspection) {
        requestedInspection = true;
        await rpc('workbench.inspect', { runId: current.runId });
        if (process.argv.includes('--keyboard')) await verify('OS keyboard automation', async () => {
          await recordKeyboardInteraction();
          keyboardSucceeded = true;
        });
      }
      const receivedInput = !keyboardSucceeded || events.some((event) => event.type === 'action' && event.data.action === 'fill') || current.durationMs >= 15000;
      if (!stoppedRecord && receivedInput && (events.some((event) => event.type === 'inspection') || current.durationMs >= 15000)) {
        stoppedRecord = true;
        await rpc('workbench.stop', { runId: current.runId });
      }
    });
    record(evidence.web, { recording });
    assert.equal(recording.status, 'stopped');
    assert.ok(recording.events.some((event) => event.type === 'action' && event.data.action === 'navigate'));
    assert.ok(recording.events.some((event) => event.type === 'inspection' && event.data.elements.some((element) => element.role === 'button')));
    if (keyboardSucceeded) assert.ok(recording.events.some((event) => event.type === 'action' && event.data.action === 'fill'));
  });

  for (const [name, language, iterations, expected, headless] of verifyDirectWeb ? [
    ['typescript', 'typescript', 3, 'passed', true], ['javascript', 'javascript', 1, 'passed', false],
    ['intentionalFailure', 'typescript', 1, 'failed', true],
  ] : []) {
    await verify(name, async () => {
      const result = await run({ kind: 'web', session: web(expected === 'failed' ? 'Intentionally incorrect' : 'Saved'), framework: 'playwright', language, options: { iterations, headless } });
      record(evidence.web, { [name]: result });
      assert.equal(result.status, expected);
      if (expected === 'passed') assert.equal(result.passedSteps, 4 * iterations);
      else {
        assert.notEqual(result.exitCode, 0);
        assert.equal(result.failedSteps, 1);
      }
    });
  }

  if (ready.capabilities.webRecording && process.argv.includes('--ui')) await verify('desktop recorder UI', async () => {
    await page.reload();
    const button = (name) => page.getByRole('button', { name, exact: true }).first();
    const dialog = page.getByRole('dialog');
    await button('Create project').click();
    await dialog.getByLabel('Project name').fill('Sprint 3.2 fixture');
    await dialog.getByLabel('Workspace path').fill(project);
    await dialog.getByRole('button', { name: 'Create project', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    await button('Create session').click();
    await dialog.getByLabel('Session name').fill('Headed recording and transcript');
    await dialog.getByRole('button', { name: 'Create session', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    await page.getByLabel('Target URL', { exact: true }).fill(origin + '/record');
    const uiHealth = await rpc('native.health');
    evidence.ui.hostBeforeRecording = { state: uiHealth.state, capabilities: uiHealth.capabilities };
    evidence.ui.rendererStatus = await page.evaluate(async () => {
      const moduleEntry = document.querySelector('script[type="module"][src]');
      const modules = moduleEntry ? await import(moduleEntry.src) : {};
      const service = Object.values(modules).find((value) => typeof value?.getNativeHostStatus === 'function');
      return service?.getNativeHostStatus();
    }).catch(() => undefined);
    await page.screenshot({ path: join(workspace, 'native-web-start.png') });
    await button('Start recorder').click();
    await button('Stop recording').waitFor({ timeout: 20000 });
    const recorderNavigationOnly = process.argv.includes('--ui-edit');
    try {
      const waitForWindowsInput = process.env.AUTOMATEPLUS_SMOKE_WAIT_FOR_WINDOWS_INPUT === '1';
      await page.getByLabel('Value for navigate').first().waitFor();
      if (!recorderNavigationOnly) {
        if (waitForWindowsInput) console.log('Isolated Chrome fixture ready for Windows input.');
        else await recordKeyboardInteraction();
        await page.getByLabel('Value for fill').first().waitFor({ timeout: waitForWindowsInput ? 120000 : 15000 });
        await page.locator('.timeline-step').getByText('click', { exact: true }).first().waitFor();
      }
      await button('Inspect page').click();
      const inspectedCount = recorderNavigationOnly ? 2 : 1;
      await page.getByText(`Inspected elements (${inspectedCount})`, { exact: true }).waitFor();
    } finally {
      evidence.ui.fixtureInputRequests = requests['/record/input'] ?? 0;
      evidence.ui.fixtureClickRequests = requests['/record/click'] ?? 0;
      await page.screenshot({ path: join(workspace, 'native-web-recording.png') });
      if (await button('Stop recording').isVisible()) {
        await button('Stop recording').click();
        await button('Start recorder').waitFor();
      }
    }
    if (!recorderNavigationOnly) {
      assert.ok(evidence.ui.fixtureInputRequests > 0);
      assert.ok(evidence.ui.fixtureClickRequests > 0);
    }
    if (recorderNavigationOnly) {
      await page.getByRole('combobox', { name: 'Action', exact: true }).selectOption('fill');
      await page.getByRole('combobox', { name: 'Locator strategy' }).selectOption('css');
      await page.getByLabel('Element locator', { exact: true }).fill('#draft');
      await page.getByLabel('Action value', { exact: true }).fill('Composed fixture value');
      await button('Add action').click();
    }
    const field = page.getByLabel('Value for fill').first();
    await field.fill('Edited dummy transcript');
    await field.press('Tab');
    await page.waitForFunction(() => Object.entries(localStorage).some(([key, text]) => key.endsWith('.sessions') && text.includes('Edited dummy transcript')));
    await page.reload();
    const reopened = page.getByLabel('Value for fill').first();
    await reopened.waitFor();
    assert.equal(await reopened.inputValue(), 'Edited dummy transcript');
    await page.screenshot({ path: join(workspace, 'native-web-after.png') });
    await button('Run session').click();
    await page.getByText('Run finished: passed.', { exact: true }).waitFor({ timeout: 30000 });
    const viewport = [];
    for (const [width, height] of [[390, 844], [600, 900], [768, 1024], [840, 1024], [1024, 768], [1280, 800], [1440, 900]]) {
      await page.setViewportSize({ width, height });
      viewport.push(await page.evaluate(() => ({
        width: innerWidth, height: innerHeight, documentWidth: document.documentElement.scrollWidth,
      })));
    }
    record(evidence.ui, { transcriptEditedAfterReload: true, recordedNavigation: true, composedFill: recorderNavigationOnly, replayPassed: true, viewport });
    assert.ok(viewport.every((item) => item.documentWidth <= item.width));
  });

  if (ready.capabilities.webRecording && process.argv.includes('--mcp')) await verify('Codex MCP client', async () => {
    assert.ok(process.env.AUTOMATEPLUS_QA_CODEX, 'Set AUTOMATEPLUS_QA_CODEX to the installed client executable.');
    const button = (name) => page.getByRole('button', { name, exact: true }).first();
    const dialog = page.getByRole('dialog');
    if (await page.getByText('No project selected', { exact: true }).count()) {
      await button('Create project').click();
      await dialog.getByLabel('Project name').fill('Sprint 3.2 Codex fixture');
      await dialog.getByLabel('Workspace path').fill(project);
      await dialog.getByRole('button', { name: 'Create project', exact: true }).click();
      await dialog.waitFor({ state: 'hidden' });
    }
    await button('Create session').click();
    await dialog.getByLabel('Session name').fill('Codex Web QA');
    await dialog.getByRole('button', { name: 'Create session', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    await page.getByLabel('Target URL', { exact: true }).fill(origin + '/web');
    await page.getByLabel('Target URL', { exact: true }).press('Tab');
    await button('Add action').click();
    await page.getByText('Recorded Action Sequence (1 steps)', { exact: true }).waitFor();
    await page.getByRole('combobox', { name: 'Action', exact: true }).selectOption('assertVisible');
    await page.getByRole('combobox', { name: 'Locator strategy' }).selectOption('css');
    await page.getByLabel('Element locator', { exact: true }).fill('#draft');
    await button('Add action').click();
    await page.getByText('Recorded Action Sequence (2 steps)', { exact: true }).waitFor();
    await button('MCP Integration').click();
    await button('Enable agent access').click();
    await button('Show configuration').click();
    const config = JSON.parse(await page.getByLabel('MCP client configuration').inputValue()).mcpServers.automateplus;
    const sessionId = (await page.getByText(/^Session ID ·/u).textContent()).split('·').at(-1).trim();
    const localConfig = await readFile(join(process.env.USERPROFILE, '.codex', 'config.toml'), 'utf8').catch(() => '');
    const disableOtherServers = [...localConfig.matchAll(/^\[mcp_servers\.([\w-]+)\]$/gm)]
      .filter((match) => match[1] !== 'automateplus').flatMap((match) => ['-c', 'mcp_servers.' + match[1] + '.enabled=false']);
    const prefix = 'mcp_servers.automateplus.';
    const codex = codexClient(process.env.AUTOMATEPLUS_QA_CODEX, [
      ...disableOtherServers,
      '-c', prefix + 'command=' + JSON.stringify(process.execPath),
      '-c', prefix + 'args=' + JSON.stringify(config.args),
      '-c', prefix + 'env_vars=["AUTOMATEPLUS_AGENT_PORT","AUTOMATEPLUS_AGENT_TOKEN"]',
      '-c', 'analytics.enabled=false', 'app-server', '--listen', 'stdio://',
    ], { ...process.env, ...config.env });
    try {
      const negotiation = await codex.request('initialize', { clientInfo: { name: 'automateplus-sprint32-qa', version: '1' }, capabilities: { experimentalApi: true } });
      assert.ok(negotiation.result, negotiation.error?.message);
      codex.notify('initialized');
      const list = await codex.request('mcpServerStatus/list', { serverName: 'automateplus', detail: 'toolsAndAuthOnly' });
      const status = list.result?.data?.find((item) => item.name === 'automateplus');
      assert.equal(Object.keys(status?.tools ?? {}).length, 11);
      const thread = await codex.request('thread/start', { cwd: project, ephemeral: true });
      const threadId = thread.result?.thread?.id;
      assert.ok(threadId, thread.error?.message);
      const call = async (tool, types = {}) => {
        const response = await codex.request('mcpServer/tool/call', { threadId, server: 'automateplus', tool, arguments: { session_id: sessionId, ...types } });
        assert.ok(response.result?.content?.[0]?.text, response.error?.message);
        return JSON.parse(response.result.content[0].text);
      };
      const inspection = await call('inspect_element_context', { platform: 'web' });
      assert.equal(inspection.status, 'inspected', inspection.reason);
      assert.ok(inspection.elements.some((element) => element.role === 'textbox'));
      const generated = await call('generate_runnable_test_script', { framework: 'playwright', language: 'typescript' });
      assert.equal(generated.status, 'generated', generated.reason);
      const executed = await call('test_web_page', { url: origin + '/web' });
      assert.equal(executed.status, 'passed', executed.reason);
      assert.equal(executed.passedSteps, 2);
      assert.ok(executed.runId && executed.artifacts?.length && executed.artifacts.every(({ sha256 }) => /^[0-9a-f]{64}$/.test(sha256)));
      await button('Revoke access').click();
      const revoked = await call('test_web_page', { url: origin + '/web' });
      assert.equal(revoked.status, 'blocked');
      record(evidence.mcp, { codex: { tools: 11, inspectionRunId: inspection.runId, generatedFiles: generated.files.length, executed, revoked: revoked.status } });
    } finally {
      codex.close();
      if (await button('Revoke access').isVisible()) await button('Revoke access').click();
    }
  });

  const runP0 = process.argv.includes('--public-web');
  const runP1 = process.argv.includes('--extended-web');
  if (ready.capabilities.webRecording && (runP0 || runP1)) {
    const secret = (key) => ({ kind: 'secret', key });
    const step = (action, css, value) => ({
      action, ...(css ? { locators: locator(css) } : {}),
      ...(value === undefined ? {} : action.startsWith('assert') ? { expectedValue: value } : { value }),
    });
    const sauce = 'https://www.saucedemo.com/';
    const orange = 'https://opensource-demo.orangehrmlive.com/web/index.php/auth/login';
    const sauceLogin = (name) => [
      step('fill', '#user-name', name), step('fill', '#password', secret('WEB_SECRET_SAUCE_PASSWORD')), step('click', '#login-button'),
    ];
    const flows = runP0 ? [
      ['saucedemo-checkout', sauce, [
        ...sauceLogin('standard_user'), step('assertVisible', '.inventory_list'),
        { ...step('fill', '.product_sort_container', 'lohi'), description: 'browserEvent:select' }, step('assertText', '.inventory_item:first-child .inventory_item_price', '$7.99'),
        step('click', '#add-to-cart-sauce-labs-backpack'), step('assertText', '.shopping_cart_badge', '1'),
        step('click', '#remove-sauce-labs-backpack'), step('assertHidden', '.shopping_cart_badge'),
        step('click', '#add-to-cart-sauce-labs-backpack'), step('click', '.shopping_cart_link'),
        step('assertText', '.cart_item .inventory_item_name', 'Sauce Labs Backpack'), step('click', '#checkout'),
        step('fill', '#first-name', 'QA'), step('fill', '#last-name', 'Demo'), step('fill', '#postal-code', '10001'),
        step('click', '#continue'), step('click', '#finish'), step('assertText', '.complete-header', 'Thank you for your order!'),
        step('click', '#react-burger-menu-btn'), step('click', '#logout_sidebar_link'), step('assertVisible', '#login-button'),
      ]],
      ['saucedemo-invalid', sauce, [
        ...sauceLogin('qa_invalid_user'), step('assertText', '[data-test="error"]', 'Epic sadface: Username and password do not match any user in this service'),
      ]],
      ['saucedemo-locked', sauce, [
        ...sauceLogin('locked_out_user'), step('assertText', '[data-test="error"]', 'Epic sadface: Sorry, this user has been locked out.'),
      ]],
      ['demoqa-text-form', 'https://demoqa.com/text-box', [
        step('fill', '#userName', 'QA Demo'), step('fill', '#userEmail', 'qa@example.com'),
        step('click', '#submit'), step('assertText', '#output #name', 'Name:QA Demo'),
      ]],
      ['orangehrm-dashboard', orange, [
        step('fill', 'input[name="username"]', 'Admin'),
        step('fill', 'input[name="password"]', secret('WEB_SECRET_ORANGE_PASSWORD')),
        step('click', 'button[type="submit"]'), step('assertText', '.oxd-topbar-header-breadcrumb h6', 'Dashboard'),
      ]],
    ] : [];
    if (runP1) flows.push(
      ['the-internet-checkboxes', 'https://the-internet.herokuapp.com/checkboxes', [
        step('click', '#checkboxes input:first-of-type'),
        step('assertVisible', '#checkboxes input:first-of-type:checked'),
      ], 1],
      ['todomvc-complete', 'https://demo.playwright.dev/todomvc/', [
        step('fill', '.new-todo', 'Sprint 3.2 demo task'), step('pressKey', '.new-todo', 'Enter'),
        step('assertText', '.todo-list label', 'Sprint 3.2 demo task'),
        step('click', '.todo-list .toggle'), step('assertVisible', '.todo-list li.completed'),
      ], 1],
      ['ui-testing-playground', 'https://uitestingplayground.com/', [
        step('assertText', '#title', 'UI Test Automation Playground'),
      ], 1],
    );
    const selectedFlows = new Set((process.env.AUTOMATEPLUS_SMOKE_PUBLIC_PROFILES ?? '').split(',').filter(Boolean));
    for (const [name, target, steps, iterations = 3] of flows) {
      if (selectedFlows.size && !selectedFlows.has(name)) continue;
      await verify(name, async () => {
        const result = await run({ kind: 'web', session: session('web', steps, target), online: true,
          framework: 'playwright', language: 'typescript', options: { iterations, headless: true } });
        record(evidence.publicWeb, { [name]: result });
        assert.equal(result.status, 'passed', result.error);
        assert.equal(result.passedSteps, steps.length * iterations);
      });
    }
  }

  if (ready.capabilities.k6Execution && process.argv.includes('--load-ui')) await verify('desktop k6 workflow', async () => {
    const button = (name) => page.getByRole('button', { name, exact: true }).first();
    const dialog = page.getByRole('dialog');
    if (await page.getByText('No project selected', { exact: true }).count()) {
      await button('Create project').click();
      await dialog.getByLabel('Project name').fill('Sprint 3.2 load fixture');
      await dialog.getByLabel('Workspace path').fill(project);
      await dialog.getByRole('button', { name: 'Create project', exact: true }).click();
      await dialog.waitFor({ state: 'hidden' });
    }
    await button('Create session').click();
    await dialog.getByLabel('Session name').fill('Native k6 UI QA');
    await dialog.locator('#session-platform').selectOption('api');
    await dialog.getByRole('button', { name: 'Create session', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    await page.getByLabel('Request URL', { exact: true }).fill(origin + '/load/ui');
    await button('Save request').click();
    await page.getByRole('button', { name: /Native k6 UI QA.*1 steps/ }).waitFor();
    assert.equal(requests['/load/ui'], undefined);
    await button('Stress').click();
    await dialog.getByRole('combobox').first().selectOption('constant-vus');
    await dialog.getByLabel('Duration (seconds)', { exact: true }).fill('10');
    await dialog.getByRole('button', { name: 'Launch k6', exact: true }).click();
    await page.getByRole('region', { name: 'Native load monitoring' }).getByText('HTTP requests/s', { exact: false }).first().waitFor();
    await page.getByRole('region', { name: 'Native load monitoring' }).locator('[aria-hidden="true"] span').first().waitFor();
    await page.screenshot({ path: join(workspace, 'native-k6-live.png') });
    await page.getByText('k6 passed.', { exact: true }).waitFor({ timeout: 30000 });
    const latest = page.getByRole('region', { name: 'Latest result' });
    await latest.getByText(new RegExp('passed · ' + requests['/load/ui'] + ' HTTP requests')).waitFor();
    assert.ok(requests['/load/ui'] > 0);
    await page.screenshot({ path: join(workspace, 'native-k6-results.png') });
    record(evidence.ui, { k6ResultsMatch: requests['/load/ui'], k6LiveSampleRendered: true });
  });

  const requiredProfiles = new Set((process.env.AUTOMATEPLUS_SMOKE_LOAD_PROFILES ?? '').split(',').filter(Boolean));
  for (const [name, options, expected = 'passed', expectedStatus = 200] of ready.capabilities.k6Execution ? cases : []) {
    if (requiredProfiles.size && !requiredProfiles.has(name)) continue;
    await verify('load/' + name, async () => {
      let cancelled = false;
      const result = await run({ kind: 'k6', session: api(name, expectedStatus), options }, async (current) => {
        if (name === 'cancel' && !cancelled && requests['/load/cancel'] > 0 && current.status === 'running') {
          cancelled = true;
          await rpc('workbench.cancel', { runId: current.runId });
        }
      });
      const observed = requests['/load/' + name] ?? 0;
      record(evidence.load, { [name]: { result, options, serverRequests: observed } });
      assert.equal(result.status, expected);
      assert.ok(observed > 0, name + ' must send real HTTP traffic');
      if (expected !== 'cancelled') assert.equal(result.metrics.totalRequests, observed);
      if (expected === 'failed') assert.notEqual(result.exitCode, 0);
      if (name === 'dropped') assert.ok(result.metrics.droppedIterations > 0);
      if (name === 'redirect') assert.equal(requests['/load/redirected'], undefined);
      if (name === 'cancel') {
        await delay(1100);
        assert.equal(requests['/load/cancel'], observed, 'traffic continues after the run is cancelled');
      }
    });
  }
} catch (error) {
  evidence.error = error instanceof Error ? error.stack : String(error);
  console.error(evidence.error);
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => undefined);
  if (app.pid && app.exitCode === null) {
    execFileSync(join(process.env.SystemRoot, 'System32', 'taskkill.exe'), ['/PID', String(app.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore', timeout: 8000 });
  }
  for (const connection of connections) connection.destroy();
  await new Promise((done) => server.close(done));
  if (failures.length) process.exitCode = 1;
  await writeFile(join(workspace, reuse ? 'report-reuse.json' : 'report.json'), JSON.stringify({ ...evidence, requests, failures }, null, 2) + '\n');
}
