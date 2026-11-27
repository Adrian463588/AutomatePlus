import { isSensitiveKey, type FarmRunSpec } from '@automate-plus/contracts';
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
    const containsLiteralCredential = (values: Record<string, unknown>) =>
      Object.entries(values).some(([key, value]) => isSensitiveKey(key) && typeof value === 'string' && value.length > 0);
    if (containsLiteralCredential(session.environmentVariables) || session.steps.some(({ apiPayload }) => apiPayload
      && (containsLiteralCredential(apiPayload.headers) || containsLiteralCredential(apiPayload.queryParams)))) {
      return blocked('Remove literal credential values or use secret references before sharing generated files.');
    }
    const framework = args.framework;
    const combination = bridge.getCapabilities().find((item) => item.platform === session.platform
      && item.framework === framework && (args.language ? item.language === args.language : true));
    if (!combination || !session.steps.length) return blocked('Choose a registered framework and a session with actions.');
    const project = await bridge.generateCode(session, combination.framework, combination.language);
    return { status: 'generated', session_id: session.id, ...project };
  }

  if (call.name === 'inspect_element_context') {
    if (args.platform !== session.platform) return blocked('The inspector platform differs from the saved session.');
    return blocked('The desktop has no verified live element inspector for this session.');
  }

  const store = useAppStore.getState();
  if (store.isRunning || store.isRecording) return blocked('Finish the current desktop operation before starting an agent run.');
  const platform = call.name === 'test_web_page' ? 'web' : call.name === 'run_load_test' ? 'k6' : args.platform;
  const expected = platform === 'appium' || platform === 'phone_farming' ? 'android' : platform === 'k6' ? 'api' : platform;
  if (session.platform !== expected) return blocked('The requested platform differs from the saved session.');
  if (!session.steps.length) return blocked('Add and save a session action before running.');
  if (call.name !== 'test_web_page' && call.name !== 'run_automation_task' && call.name !== 'run_load_test') {
    return blocked('Unknown desktop agent operation.');
  }

  if (platform === 'web' || platform === 'appium') {
    const summary = await bridge.runInteractiveTest(session, () => undefined);
    return blocked(summary.error ?? 'This interactive runner is unavailable.');
  }
  if (platform === 'k6') {
    if (!loopbackOrigin(firstRequest)) return blocked('Agent load testing requires a saved loopback fixture URL.');
    return blocked('The desktop has no verified k6 executor. Export a k6 project from the saved session.');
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
