import { isSensitiveKey, type FarmRunSpec, type RunSummary } from '@automate-plus/contracts';
import type { SessionRecord } from '@automate-plus/persistence';
import { bridge } from './desktopBridge.js';
import { useAppStore } from '../store/appStore.js';

export interface AgentCall {
  name: string;
  arguments: Record<string, unknown>;
}

export interface AgentScope {
  session: SessionRecord;
  deviceIds: string[];
}

const blocked = (reason: string) => ({ status: 'blocked' as const, reason });

function agentRunReceipt(summary: RunSummary) {
  const { status, runId, passedSteps, failedSteps, totalSteps, durationMs, metrics, exitCode } = summary;
  const artifacts = summary.artifacts?.map(({ kind, sha256 }) => ({ kind, sha256 }));
  return { status, runId, passedSteps, failedSteps, totalSteps, durationMs, metrics, exitCode, artifacts, reason: summary.error };
}

async function runScopedNative<T>(signal: AbortSignal, run: () => Promise<T>) {
  if (signal.aborted) return { status: 'cancelled' };
  useAppStore.setState({ isRunning: true, feedback: { kind: 'pending', message: 'Preparing the authorized native operation…' } });
  const onAbort = () => { void bridge.cancelExecution().catch(() => undefined); };
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    return await run();
  } catch (error) {
    if (signal.aborted) return { status: 'cancelled' };
    return blocked(error instanceof Error ? error.message : 'Native operation unavailable.');
  } finally {
    signal.removeEventListener('abort', onAbort);
    useAppStore.setState({ isRunning: false });
  }
}

function loopbackOrigin(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.includes('{{')) return undefined;
  try {
    const url = new URL(value);
    if (['127.0.0.1', '[::1]'].includes(url.hostname) && ['http:', 'https:'].includes(url.protocol)
      && !url.username && !url.password) return url.origin;
  } catch {
    return undefined;
  }
  return undefined;
}

function containsLiteralCredential(values: Record<string, unknown>): boolean {
  return Object.entries(values).some(([key, value]) => isSensitiveKey(key) && typeof value === 'string' && value.length > 0);
}

function hasCredentialParameters(params: URLSearchParams): boolean {
  for (const [key, value] of params) {
    if (value && isSensitiveKey(key)) return true;
  }
  return false;
}

function hasCredentialUrl(value: unknown): boolean {
  if (typeof value !== 'string' || !value) return false;
  try {
    const url = new URL(value, 'https://fixture.invalid');
    return Boolean(url.username || url.password) || hasCredentialParameters(url.searchParams)
      || hasCredentialParameters(new URLSearchParams(url.hash.slice(1)));
  } catch {
    return true;
  }
}

function hasUnsafeBody(bodyType: string, content: unknown): boolean {
  if (typeof content !== 'string' || !content) return false;
  if (bodyType === 'x-www-form-urlencoded') return !content.includes('=') || hasCredentialParameters(new URLSearchParams(content));
  if (bodyType !== 'json') return true;
  try {
    const root: unknown = JSON.parse(content);
    if (root === null || typeof root !== 'object') return true;
    const pending: object[] = [root];
    while (pending.length) {
      for (const [key, value] of Object.entries(pending.pop()!)) {
        if (isSensitiveKey(key) && value !== null && value !== '') return true;
        if (value !== null && typeof value === 'object') pending.push(value);
      }
    }
    return false;
  } catch {
    return true;
  }
}

export async function handleAgentCall(call: AgentCall, scope: AgentScope, signal: AbortSignal) {
  const args = call.arguments;
  if (!args || typeof args !== 'object' || Array.isArray(args)) return blocked('Tool arguments are required.');
  const id = args.session_id ?? args.task_id;
  if (id !== scope.session.id) return blocked('The requested session is outside the desktop grant.');
  const saved = await bridge.sessionRepo.getById(scope.session.id);
  if (!saved || saved.projectId !== scope.session.projectId || saved.updatedAt !== scope.session.updatedAt) {
    return blocked('The shared session changed. Enable access again for the updated session.');
  }
  if (signal.aborted) return { status: 'cancelled' };
  const session = saved.ir;
  const options = call.name === 'run_automation_task' && args.params && typeof args.params === 'object'
    ? args.params as Record<string, unknown> : args;
  const targetUrl = options.targetUrl ?? options.url;
  const firstRequest = session.steps.find((step) => step.action === 'httpRequest')?.apiPayload?.url;
  if (targetUrl !== undefined && targetUrl !== (session.platform === 'api' ? firstRequest : session.targetConfig.startUrl)) {
    return blocked('The requested target differs from the saved session target.');
  }

  if (call.name === 'generate_runnable_test_script') {
    if (containsLiteralCredential(session.environmentVariables) || hasCredentialUrl(session.targetConfig.startUrl)
      || session.steps.some((step) => {
        const request = step.apiPayload;
        if (request && (containsLiteralCredential(request.headers) || containsLiteralCredential(request.queryParams)
          || hasCredentialUrl(request.url) || hasUnsafeBody(request.bodyType, request.bodyContent))) {
          return true;
        }
        if (step.action === 'navigate' && hasCredentialUrl(step.value)) return true;
        if (step.action === 'assertUrl' && hasCredentialUrl(step.expectedValue ?? step.value)) return true;
        return step.platform === 'web' && step.action === 'fill' && typeof step.value === 'string' && step.value.length > 0
          && step.locators?.some((locator) => isSensitiveKey(locator.value) || Boolean(locator.name && isSensitiveKey(locator.name)));
      })) {
      return blocked('Remove literal credentials and use structured request data or secret references before sharing generated files.');
    }
    const framework = args.framework;
    const combination = bridge.getCapabilities().find((item) => item.platform === session.platform
      && item.framework === framework && (args.language ? item.language === args.language : true));
    if (!combination || !session.steps.length) return blocked('Choose a registered framework and a session with actions.');
    const project = await bridge.generateCode(session, combination.framework, combination.language);
    return { status: 'generated', session_id: session.id, ...project };
  }

  const store = useAppStore.getState();
  if (store.isRunning || store.isRecording || store.isConnectingRecorder) return blocked('Finish the current desktop operation before starting an agent run.');

  if (call.name === 'inspect_element_context') {
    if (args.platform !== session.platform) return blocked('The inspector platform differs from the saved session.');
    if (session.platform !== 'web' || !loopbackOrigin(session.targetConfig.startUrl) || !bridge.getNativeHostStatus().webRecording) {
      return blocked('Agent Web inspection requires a verified browser and a saved loopback target.');
    }
    return runScopedNative(signal, async () => {
      const { summary, elements } = await bridge.inspectSavedWebTarget(session);
      if (summary.status !== 'stopped') return agentRunReceipt(summary);
      const matches = typeof args.selector === 'string'
        ? elements.filter((element) => element.locators.some((locator) => locator.value === args.selector)) : elements;
      return { status: 'inspected', runId: summary.runId, source: 'untrusted-page-data', elements: matches };
    });
  }

  const platform = call.name === 'test_web_page' ? 'web' : call.name === 'run_load_test' ? 'k6' : args.platform;
  const expected = platform === 'appium' || platform === 'phone_farming' ? 'android' : platform === 'k6' ? 'api' : platform;
  if (session.platform !== expected) return blocked('The requested platform differs from the saved session.');
  if (!session.steps.length) return blocked('Add and save a session action before running.');
  if (call.name !== 'test_web_page' && call.name !== 'run_automation_task' && call.name !== 'run_load_test') {
    return blocked('Unknown desktop agent operation.');
  }

  if (platform === 'web') {
    if (!loopbackOrigin(session.targetConfig.startUrl) || session.steps.length > 20 || !bridge.getNativeHostStatus().webRecording) {
      return blocked('Agent Web replay requires a verified browser and up to 20 saved actions on one loopback origin.');
    }
    const framework = options.framework ?? options.exportFramework ?? 'playwright';
    const language = options.language ?? options.exportLanguage ?? 'typescript';
    if (framework !== 'playwright' || (language !== 'javascript' && language !== 'typescript')) {
      return blocked('Agent native replay supports Playwright JavaScript or TypeScript.');
    }
    return runScopedNative(signal, async () => {
      const summary = await bridge.runNativeTest(session, framework, language, () => undefined, { headless: true });
      useAppStore.setState({ lastRunSummary: summary, feedback: {
        kind: summary.status === 'passed' ? 'success' : summary.status === 'cancelled' ? 'cancelled' : summary.status === 'blocked' ? 'blocked' : 'error',
        message: 'Agent Web run ' + summary.status + '.',
      } });
      return agentRunReceipt(summary);
    });
  }
  if (platform === 'appium') {
    const summary = await bridge.runInteractiveTest(session, () => undefined);
    return blocked(summary.error ?? 'This interactive runner is unavailable.');
  }
  if (platform === 'k6') {
    const request = session.steps.find((step) => step.action === 'httpRequest')?.apiPayload;
    if (!loopbackOrigin(firstRequest) || !request || !['GET', 'HEAD'].includes(request.method) || !bridge.getNativeHostStatus().k6Execution) {
      return blocked('Agent load testing requires a verified k6 executable and a saved loopback GET or HEAD request.');
    }
    const { targetRps = 1, durationSeconds = 3, maxVUs = 1 } = options;
    const within = (value: unknown, max: number): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= max;
    if (!within(targetRps, 10) || !within(durationSeconds, 20) || !within(maxVUs, 10)) {
      return blocked('Choose up to ten iterations per second, ten VUs, and twenty seconds for an agent load run.');
    }
    return runScopedNative(signal, async () => {
      const summary = await bridge.runK6Stress(session, { executor: 'constant-arrival-rate', durationSeconds, maxVUs, targetRps, preAllocatedVUs: 1 }, () => undefined);
      useAppStore.setState({ lastRunSummary: summary });
      return agentRunReceipt(summary);
    });
  }

  if (platform === 'phone_farming') {
    if (store.activeSession?.id !== session.id || !scope.deviceIds.length) {
      return blocked('Select authorized devices and share the active Android session before running a farm test.');
    }
    const spec: FarmRunSpec = {
      schemaVersion: 1, sessionId: session.id, strategy: 'all-devices', deviceIds: scope.deviceIds,
      iterationsPerDevice: 1, maxParallelDevices: 1, iterationDelayMs: 0, failurePolicy: 'continue-other-devices',
    };
    const onAbort = () => { void bridge.cancelExecution().catch(() => undefined); };
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      await store.runFarmTest(spec);
      const summary = useAppStore.getState().lastFarmSummary;
      if (!summary || summary === store.lastFarmSummary) return blocked(useAppStore.getState().feedback.message);
      const { status, farmRunId, totalCompletedIterations, totalPassedIterations } = summary;
      return { status, farmRunId, totalCompletedIterations, totalPassedIterations };
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  }

  const origin = loopbackOrigin(firstRequest);
  if (platform !== 'api' || !origin || session.steps.length > 20
    || session.steps.some((step) => step.action === 'sleep' || step.timeoutMs > 5000
      || (step.apiPayload && (loopbackOrigin(step.apiPayload.url) !== origin || !['GET', 'HEAD'].includes(step.apiPayload.method))))
    || session.steps.filter((step) => step.action === 'httpRequest').length > 3) {
    return blocked('Agent API runs allow up to three saved GET/HEAD requests to one loopback fixture, with timeouts of at most five seconds.');
  }
  useAppStore.setState({ isRunning: true, feedback: { kind: 'pending', message: 'Running the authorized API session…' } });
  const onAbort = () => { void bridge.apiRunner.stop(); };
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    const summary = await bridge.runInteractiveTest(session, () => undefined, origin);
    useAppStore.setState({ lastRunSummary: summary, feedback: {
      kind: summary.status === 'passed' ? 'success' : summary.status === 'cancelled' ? 'cancelled'
        : summary.status === 'blocked' ? 'blocked' : 'error',
      message: 'Agent API run ' + summary.status + '.',
    } });
    const { status, runId, passedSteps, failedSteps, totalSteps, durationMs, metrics } = summary;
    return { status, runId, passedSteps, failedSteps, totalSteps, durationMs, metrics };
  } finally {
    signal.removeEventListener('abort', onAbort);
    useAppStore.setState({ isRunning: false });
  }
}
