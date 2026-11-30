import { createConnection } from 'node:net';

const protocolVersion = '2024-11-05';
const maxRequestBytes = 64 * 1024;
const maxResponseBytes = 512 * 1024;
const sessionId = { type: 'string', minLength: 1, maxLength: 128 };
const text = { type: 'string', minLength: 1, maxLength: 2048 };
const platform = { enum: ['web', 'appium', 'phone_farming', 'k6', 'api'] };
const format = { framework: text, language: text, exportFramework: text, exportLanguage: text };
const web = { session_id: sessionId, url: text, targetUrl: text, ...format };
const load = {
  session_id: sessionId, targetUrl: text,
  targetRps: { type: 'integer', minimum: 1, maximum: 10 },
  durationSeconds: { type: 'integer', minimum: 1, maximum: 30 },
  maxVUs: { type: 'integer', minimum: 1, maximum: 10 },
};

function tool(name, description, properties, required = ['session_id']) {
  return { name, description, inputSchema: { type: 'object', properties, required } };
}

const tools = [
  tool('run_automation_task', 'Run the desktop-authorized session. task_id identifies the saved session.', {
    platform, task_id: sessionId, params: { type: 'object' },
  }, ['platform', 'task_id']),
  tool('inspect_element_context', 'Inspect the authorized session target when a live inspector is available.', {
    session_id: sessionId, platform: { enum: ['web', 'android'] }, url: text, selector: text,
  }, ['session_id', 'platform']),
  tool('generate_runnable_test_script', 'Generate from the saved session and the registered capability matrix.', {
    session_id: sessionId, target_scenario: text, ...format,
  }, ['session_id', 'framework']),
  tool('run_load_test', 'Run a bounded k6 test against an authorized local fixture when verified k6 is available.', load),
  tool('test_web_page', 'Run the saved Web session in the authorized scope.', web),
  tool('automateplus_run_web', 'Alias for test_web_page.', web),
  tool('automateplus_run_android', 'Run the authorized Android session through the desktop.', { session_id: sessionId, ...format }),
  tool('automateplus_run_phone_farm', 'Replay the authorized Android session on the devices selected in the desktop.', { session_id: sessionId }),
  tool('automateplus_run_k6', 'Alias for run_load_test.', load),
  tool('automateplus_inspect_web_elements', 'Inspect the authorized Web session target.', { session_id: sessionId, url: text, selector: text }),
  tool('automateplus_generate_test_script', 'Alias for generate_runnable_test_script.', { session_id: sessionId, ...format }, ['session_id', 'framework']),
];
const definitions = new Map(tools.map((item) => [item.name, item]));
const aliases = new Map([
  ['automateplus_run_web', ['test_web_page', {}]],
  ['automateplus_run_android', ['run_automation_task', { platform: 'appium' }]],
  ['automateplus_run_phone_farm', ['run_automation_task', { platform: 'phone_farming' }]],
  ['automateplus_run_k6', ['run_load_test', {}]],
  ['automateplus_inspect_web_elements', ['inspect_element_context', { platform: 'web' }]],
  ['automateplus_generate_test_script', ['generate_runnable_test_script', {}]],
]);

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validate(args, schema) {
  if (!isObject(args) || schema.required.some((key) => !Object.hasOwn(args, key))) return false;
  for (const [key, spec] of Object.entries(schema.properties)) {
    if (!Object.hasOwn(args, key)) continue;
    const value = args[key];
    if (spec.enum && !spec.enum.includes(value)) return false;
    if (spec.type === 'string' && (typeof value !== 'string' || value.trim().length < spec.minLength || value.length > spec.maxLength)) return false;
    if (spec.type === 'object' && !isObject(value)) return false;
    if (spec.type === 'integer' && (!Number.isInteger(value) || value < spec.minimum || value > spec.maximum)) return false;
  }
  return true;
}

function callResult(result) {
  return {
    content: [{ type: 'text', text: JSON.stringify(result) }],
    isError: !['passed', 'generated', 'inspected'].includes(result.status),
  };
}

function delegate(request, signal) {
  const port = Number(process.env.AUTOMATEPLUS_AGENT_PORT);
  const token = process.env.AUTOMATEPLUS_AGENT_TOKEN ?? '';
  if (!Number.isInteger(port) || port < 1 || port > 65535 || !/^[a-f0-9]{64}$/u.test(token)) {
    return Promise.resolve({ status: 'blocked', reason: 'Enable agent access for a session in the running AutomatePlus desktop and use its client configuration.' });
  }
  return new Promise((resolve) => {
    const socket = createConnection({ host: '127.0.0.1', port, signal });
    const timer = setTimeout(() => finish({ status: 'blocked', reason: 'The desktop agent request timed out.' }), 45_000);
    let received = Buffer.alloc(0);
    function finish(value) {
      clearTimeout(timer);
      socket.destroy();
      resolve(value);
    }
    socket.once('connect', () => socket.write(JSON.stringify({ token, request }) + '\n'));
    socket.on('data', (chunk) => {
      if (received.length + chunk.length > maxResponseBytes + 1) return finish({ status: 'blocked', reason: 'The desktop response exceeds the size limit.' });
      received = Buffer.concat([received, chunk]);
      const end = received.indexOf(10);
      if (end < 0) return;
      try {
        const result = JSON.parse(received.toString('utf8', 0, end));
        if (!isObject(result) || typeof result.status !== 'string') throw new Error('Malformed reply');
        finish(result);
      } catch {
        finish({ status: 'blocked', reason: 'The desktop returned an invalid reply.' });
      }
    });
    socket.once('error', () => finish({ status: 'blocked', reason: 'The authorized desktop connection is unavailable.' }));
    socket.once('end', () => finish({ status: 'blocked', reason: 'The desktop closed the agent connection.' }));
  });
}

const reply = (message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
let state = 'new';
let active;
async function handle(request) {
  if (!isObject(request) || request.jsonrpc !== '2.0' || typeof request.method !== 'string') {
    reply({ id: request?.id ?? null, error: { code: -32600, message: 'Invalid JSON-RPC request.' } });
    return;
  }
  const { method, id, params } = request;
  if (id === undefined) {
    if (method === 'notifications/initialized' && state === 'initializing') state = 'ready';
    if (method === 'notifications/cancelled' && active?.id === params?.requestId) active?.controller.abort();
    return;
  }
  if (!Number.isSafeInteger(id) && (typeof id !== 'string' || id.length > 256)) {
    reply({ id: null, error: { code: -32600, message: 'Invalid JSON-RPC request ID.' } });
    return;
  }
  if (method === 'initialize' && state === 'new') {
    if (typeof params?.protocolVersion !== 'string' || !params.protocolVersion || !isObject(params.capabilities)
      || !isObject(params.clientInfo) || typeof params.clientInfo.name !== 'string' || !params.clientInfo.name
      || typeof params.clientInfo.version !== 'string' || !params.clientInfo.version) {
      reply({ id, error: { code: -32602, message: 'Invalid MCP initialization parameters.' } });
      return;
    }
    state = 'initializing';
    reply({ id, result: { protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'automate-plus-mcp', version: '1.8.0' } } });
    return;
  }
  if (method === 'ping') {
    reply({ id, result: {} });
    return;
  }
  if (state !== 'ready') {
    reply({ id, error: { code: -32600, message: 'Complete MCP initialization before requesting tools.' } });
    return;
  }
  if (method === 'tools/list') {
    reply({ id, result: { tools } });
    return;
  }
  const definition = definitions.get(params?.name);
  if (method !== 'tools/call' || !definition) {
    reply({ id, error: { code: -32601, message: 'Unknown method or tool.' } });
    return;
  }
  if (!validate(params.arguments, definition.inputSchema)) {
    reply({ id, result: callResult({ status: 'invalid', reason: 'Tool arguments do not match the advertised schema.' }) });
    return;
  }
  if (active) {
    reply({ id, result: callResult({ status: 'blocked', reason: 'One desktop agent call is already active.' }) });
    return;
  }
  const [name, overrides] = aliases.get(definition.name) ?? [definition.name, {}];
  const args = { ...params.arguments, ...overrides };
  const controller = new AbortController();
  active = { id, controller };
  try {
    const result = await delegate({ name, arguments: args }, controller.signal);
    if (!controller.signal.aborted) reply({ id, result: callResult(result) });
  } finally {
    active = undefined;
  }
}

let frame = Buffer.alloc(0);
let oversized = false;
for await (const chunk of process.stdin) {
  let offset = 0;
  while (offset < chunk.length) {
    const end = chunk.indexOf(10, offset);
    const part = chunk.subarray(offset, end < 0 ? chunk.length : end);
    oversized ||= frame.length + part.length > maxRequestBytes;
    if (!oversized) frame = Buffer.concat([frame, part]);
    if (end < 0) break;
    if (oversized) {
      reply({ id: null, error: { code: -32700, message: 'MCP request exceeds size limit.' } });
    } else if (frame.length) {
      try {
        const request = JSON.parse(frame.toString('utf8'));
        void handle(request).catch(() => reply({ id: request?.id ?? null, error: { code: -32603, message: 'MCP request failed.' } }));
      } catch {
        reply({ id: null, error: { code: -32700, message: 'Invalid JSON.' } });
      }
    }
    oversized = false;
    frame = Buffer.alloc(0);
    offset = end + 1;
  }
}
active?.controller.abort();
