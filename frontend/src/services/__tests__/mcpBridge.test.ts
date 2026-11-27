import { createServer } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionRecord } from '@automate-plus/persistence';
import { bridge } from '../desktopBridge.js';
import { handleAgentCall, type AgentScope } from '../mcpBridge.js';

const sessionId = '10000000-0000-4000-8000-000000000001';
const projectId = '20000000-0000-4000-8000-000000000001';
const signal = new AbortController().signal;

function apiSession(url: string): AgentScope {
  const session: SessionRecord = {
    id: sessionId, projectId, name: 'Local QA fixture', platform: 'api', createdAt: 1, updatedAt: 1,
    ir: {
      id: sessionId, projectId, name: 'Local QA fixture', schemaVersion: 2, platform: 'api',
      targetConfig: {}, environmentVariables: {}, createdAt: 1, updatedAt: 1,
      steps: [
        { id: '30000000-0000-4000-8000-000000000001', schemaVersion: 2, platform: 'api', stepNumber: 1, locators: [],
          action: 'httpRequest', timeoutMs: 2000, timestamp: 1, optional: false,
          apiPayload: { url, method: 'GET', queryParams: {}, headers: {}, bodyType: 'none', extractedVariables: [] } },
        { id: '30000000-0000-4000-8000-000000000002', schemaVersion: 2, platform: 'api', stepNumber: 2, locators: [],
          action: 'assertStatusCode', timeoutMs: 1000, timestamp: 2, optional: false, expectedValue: '200' },
      ],
    },
  };
  return { session, deviceIds: [] };
}

afterEach(() => vi.restoreAllMocks());

describe('Desktop MCP session grant', () => {
  it('blocks foreign IDs without reading storage and blocks edited sessions', async () => {
    const scope = apiSession('http://127.0.0.1:8732/health');
    const read = vi.spyOn(bridge.sessionRepo, 'getById').mockResolvedValue({ ...scope.session, updatedAt: 2 });
    const call = { name: 'generate_runnable_test_script', arguments: { session_id: 'different' } };
    expect(await handleAgentCall(call, scope, signal)).toMatchObject({ status: 'blocked' });
    expect(read).not.toHaveBeenCalled();
    call.arguments.session_id = sessionId;
    expect(await handleAgentCall(call, scope, signal)).toMatchObject({ status: 'blocked' });
  });

  it('uses the saved IR and shared generator, and blocks caller-supplied targets', async () => {
    const scope = apiSession('http://127.0.0.1:8732/health');
    vi.spyOn(bridge.sessionRepo, 'getById').mockResolvedValue(scope.session);
    const call = { name: 'generate_runnable_test_script', arguments: { session_id: sessionId, framework: 'http', language: 'typescript' } };
    expect(await handleAgentCall(call, scope, signal)).toMatchObject({ status: 'generated', session_id: sessionId, files: expect.any(Array) });
    expect(await handleAgentCall({ ...call, arguments: { ...call.arguments, url: 'http://127.0.0.1:8733/' } }, scope, signal))
      .toMatchObject({ status: 'blocked' });
  });

  it('blocks exporting a saved literal authorization value to an agent', async () => {
    const scope = apiSession('http://127.0.0.1:8732/health');
    const payload = scope.session.ir.steps[0].apiPayload;
    if (!payload) throw new Error('Expected an API request fixture');
    payload.headers.Authorization = 'example credential used by the regression fixture';
    vi.spyOn(bridge.sessionRepo, 'getById').mockResolvedValue(scope.session);
    const call = { name: 'generate_runnable_test_script', arguments: { session_id: sessionId, framework: 'http' } };
    expect(await handleAgentCall(call, scope, signal)).toMatchObject({ status: 'blocked' });
  });

  it('returns measured results through the shared runner and rejects redirects', async () => {
    let requests = 0;
    let redirect = false;
    const server = createServer((_request, response) => {
      requests++;
      if (redirect) response.writeHead(302, { Location: '/outside-original-path' });
      else response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end('{"ok":true}');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Fixture did not bind a TCP port');
      const scope = apiSession('http://127.0.0.1:' + address.port + '/health');
      vi.spyOn(bridge.sessionRepo, 'getById').mockResolvedValue(scope.session);
      vi.spyOn(bridge.runRepo, 'saveRun').mockImplementation(async (run) => run);
      const call = { name: 'run_automation_task', arguments: { task_id: sessionId, platform: 'api' } };
      expect(await handleAgentCall(call, scope, signal)).toMatchObject({
        status: 'passed', passedSteps: 2, metrics: { lastStatusCode: 200 }, runId: expect.any(String),
      });
      redirect = true;
      expect(await handleAgentCall(call, scope, signal)).toMatchObject({ status: 'failed' });
      expect(requests).toBe(2);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
