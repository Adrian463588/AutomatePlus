import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const entry = process.argv[2] ?? fileURLToPath(new URL('mcp-server.mjs', import.meta.url));
const environment = { ...process.env };
delete environment.AUTOMATEPLUS_AGENT_PORT;
delete environment.AUTOMATEPLUS_AGENT_TOKEN;
const child = spawn(process.execPath, [entry], {
  env: environment, stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true,
});
const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
const timeout = setTimeout(() => child.kill(), 8000);
let id = 0;

function send(method, params, requestId) {
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: requestId, method, params }) + '\n');
}

async function request(method, params) {
  send(method, params, ++id);
  const line = await lines.next();
  assert.equal(line.done, false, 'The server closed stdout before replying');
  const response = JSON.parse(line.value);
  assert.equal(response.id, id, 'Notifications must not produce protocol responses');
  return response;
}

try {
  const malformedInit = await request('initialize', { protocolVersion: '2024-11-05', capabilities: [] });
  assert.equal(malformedInit.error?.code, -32602);
  const handshake = await request('initialize', {
    protocolVersion: '2026-01-01', capabilities: {}, clientInfo: { name: 'automateplus-verifier', version: '1' },
  });
  assert.equal(handshake.result.protocolVersion, '2024-11-05');
  assert.equal((await request('tools/list', {})).error?.code, -32600);
  send('notifications/initialized', {});
  const tools = (await request('tools/list', {})).result.tools;
  assert.equal(tools.length, 11);
  const sid = '00000000-0000-4000-8000-000000000001';
  const toolArgs = {
    run_automation_task: { platform: 'web', task_id: sid },
    inspect_element_context: { platform: 'web', session_id: sid },
    generate_runnable_test_script: { session_id: sid, framework: 'playwright' },
    run_load_test: { session_id: sid, targetUrl: 'http://127.0.0.1:5177/' },
    test_web_page: { session_id: sid, url: 'http://127.0.0.1:5177/' },
    automateplus_inspect_web_elements: { session_id: sid },
    automateplus_run_web: { session_id: sid },
    automateplus_run_android: { session_id: sid },
    automateplus_run_phone_farm: { session_id: sid },
    automateplus_run_k6: { session_id: sid },
    automateplus_generate_test_script: { session_id: sid, framework: 'playwright' },
  };
  for (const [name, args] of Object.entries(toolArgs)) {
    assert.ok(tools.some((tool) => tool.name === name), name);
    const response = await request('tools/call', { name, arguments: args });
    assert.equal(response.result?.isError, true, name);
    const result = JSON.parse(response.result.content[0].text);
    assert.equal(result.status, 'blocked', name);
    assert.equal(result.metrics, undefined, name);
  }
  const invalid = await request('tools/call', {
    name: 'generate_runnable_test_script', arguments: { framework: 'playwright' },
  });
  assert.equal(invalid.result?.isError, true);
  assert.equal(JSON.parse(invalid.result.content[0].text).status, 'invalid');
  assert.equal((await request('bogus', {})).error.code, -32601);
  child.stdin.write('{\n');
  assert.equal(JSON.parse((await lines.next()).value).error.code, -32700);
  child.stdin.write(' '.repeat(64 * 1024 + 1) + '\n');
  assert.match(JSON.parse((await lines.next()).value).error.message, /size limit/u);
  assert.deepEqual((await request('ping', {})).result, {});
  console.log('MCP stdio initialized, listed 11 tools, and failed closed for every tool without desktop authorization.');
} finally {
  clearTimeout(timeout);
  child.stdin.end();
  child.kill();
}
