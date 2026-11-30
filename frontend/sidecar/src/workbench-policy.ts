import type { SessionIR } from '@automate-plus/ir-schema';

const webProfiles = new Set([
  'https://www.saucedemo.com',
  'https://demoqa.com',
  'https://opensource-demo.orangehrmlive.com',
  'https://the-internet.herokuapp.com',
  'https://demo.playwright.dev',
  'https://uitestingplayground.com',
]);

export function authorizeTarget(value: unknown, platform: 'web' | 'k6', allowOnline: boolean): string {
  if (typeof value !== 'string' || value.length > 2048) throw new Error('A bounded HTTP target URL is required.');
  const url = new URL(value);
  if (url.username || url.password || [...url.searchParams.keys()].some((key) => /token|password|secret|api.?key|signature/i.test(key))) {
    throw new Error('Inline credentials are not allowed in a native target URL.');
  }
  if (url.protocol === 'http:' && (url.hostname === '127.0.0.1' || url.hostname === '[::1]') && url.port) return url.origin;
  if (platform === 'web' && allowOnline && webProfiles.has(url.origin)) return url.origin;
  throw new Error(platform === 'web'
    ? 'Choose a loopback HTTP target or enable authorized demo mode for a declared origin.'
    : 'Native k6 requires an explicit loopback HTTP target and port.');
}

export function webOrigin(session: SessionIR, allowOnline: boolean): string {
  const origin = authorizeTarget(session.targetConfig.startUrl, 'web', allowOnline);
  for (const step of session.steps) {
    if (step.action === 'navigate' && authorizeTarget(step.value, 'web', allowOnline) !== origin) {
      throw new Error('Native replay requires a single authorized origin.');
    }
  }
  return origin;
}

export function authorizeLoadSession(session: SessionIR): void {
  const requests = session.steps.filter((step) => step.action === 'httpRequest');
  if (requests.length !== 1 || session.steps.length > 10) {
    throw new Error('Native load testing requires exactly one saved HTTP request and at most nine checks.');
  }
  const request = requests[0].apiPayload;
  if (!request || session.steps[0] !== requests[0] || session.steps.slice(1).some((step) => !step.action.startsWith('assert'))) {
    throw new Error('Native load testing requires the request first, followed by checks.');
  }
  authorizeTarget(request.url, 'k6', false);
  if (request.extractedVariables.length || Object.keys(request.headers).some((key) => /^(?:host|proxy-.+)$/i.test(key))
      || [...Object.entries(request.headers), ...Object.entries(request.queryParams)]
        .some(([key, value]) => /token|password|secret|api.?key|authorization|cookie/i.test(key) && typeof value === 'string')) {
    throw new Error('Use secret references and a fixed loopback request without proxy overrides.');
  }
  if (requests[0].timeoutMs > 15_000) throw new Error('Loopback load testing allows request timeouts up to 15 seconds.');
}

export function loadWorkload(input: Record<string, unknown>) {
  const { targetRps = 1, durationSeconds = 10, maxVUs = 5, preAllocatedVUs = maxVUs, vus = maxVUs, iterations = 10 } = input;
  const executor = input.executor ?? 'constant-arrival-rate';
  const within = (value: unknown, max: number): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= max;
  if (!within(targetRps, 10) || !within(durationSeconds, 120) || !within(maxVUs, 10)
      || !within(preAllocatedVUs, maxVUs) || !within(vus, maxVUs) || !within(iterations, 1200)) {
    throw new Error('Load profile exceeds the bounds for loopback verification.');
  }
  if (!['constant-arrival-rate', 'ramping-arrival-rate', 'constant-vus', 'ramping-vus', 'shared-iterations', 'per-vu-iterations'].includes(String(executor))) {
    throw new Error('Unsupported k6 workload executor.');
  }
  if ((executor === 'per-vu-iterations' && iterations * vus > 1200)
      || (executor === 'shared-iterations' && iterations < vus)
      || ((executor === 'ramping-vus' || executor === 'ramping-arrival-rate') && durationSeconds < 2)) {
    throw new Error('The selected executor requires a bounded iteration count or at least two seconds for ramping.');
  }
  return { targetRps, durationSeconds, maxVUs, preAllocatedVUs, vus, iterations, executor: String(executor) };
}
