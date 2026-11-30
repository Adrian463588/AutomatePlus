import React, { useEffect, useRef, useState } from 'react';
import { bridge } from '../../services/desktopBridge.js';
import { handleAgentCall, type AgentCall, type AgentScope } from '../../services/mcpBridge.js';
import { useAppStore } from '../../store/appStore.js';

interface Connection {
  scope: AgentScope;
  config: string;
  grantToken: string;
}

export const McpBridgeView: React.FC = () => {
  const session = useAppStore((state) => state.activeSession);
  const deviceIds = useAppStore((state) => state.selectedDeviceIds);
  const [connection, setConnection] = useState<Connection>();
  const [message, setMessage] = useState('Agent access is off.');
  const [pending, setPending] = useState(false);
  const [showConfig, setShowConfig] = useState(false);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (!connection) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    let request: AbortController | undefined;
    let connectionMonitor: ReturnType<typeof setInterval> | undefined;
    const { grantToken } = connection;

    const poll = async () => {
      try {
        const call = await bridge.agentRequest<AgentCall | null>('agent.poll', { grantToken });
        if (stopped || !call) return;
        request = new AbortController();
        const active = request;
        setMessage('Authenticated client called ' + call.name + '.');
        connectionMonitor = setInterval(() => {
          void bridge.agentRequest<boolean>('agent.connected', { grantToken }).then((connected) => {
            if (!connected) active.abort();
          }).catch(() => active.abort());
        }, 250);
        let result;
        try {
          if (!await bridge.agentRequest<boolean>('agent.connected', { grantToken })) active.abort();
          result = await handleAgentCall(call, connection.scope, active.signal);
        } catch {
          result = { status: 'failed', reason: 'The desktop could not complete the request. Check the session and framework.' };
        }
        clearInterval(connectionMonitor);
        request = undefined;
        if (stopped) return;
        try {
          await bridge.agentRequest('agent.finish', { grantToken, response: result });
          setMessage(call.name + ' · ' + result.status);
        } catch {
          setMessage('The client disconnected before the desktop could return its result.');
        }
      } catch {
        if (!stopped) {
          setMessage('The local agent connection closed. Enable access again to reconnect.');
          setConnection(undefined);
        }
      } finally {
        if (!stopped) timer = setTimeout(() => { void poll(); }, 250);
      }
    };
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
      clearInterval(connectionMonitor);
      request?.abort();
      void bridge.agentRequest('agent.close', { grantToken }).catch(() => undefined);
    };
  }, [connection]);

  const enable = async () => {
    if (!session || pending || !bridge.hasNativeBridge()) return;
    setPending(true);
    try {
      const saved = await bridge.sessionRepo.getById(session.id);
      if (!saved || saved.projectId !== session.projectId || useAppStore.getState().activeSession?.id !== session.id) {
        setMessage('Select a saved session before enabling agent access.');
        return;
      }
      const token = Array.from(crypto.getRandomValues(new Uint8Array(32)), (value) => value.toString(16).padStart(2, '0')).join('');
      const address = await bridge.agentRequest<{ port: number; entrypoint: string }>('agent.open', { token });
      if (!mounted.current) {
        await bridge.agentRequest('agent.close', { grantToken: token });
        return;
      }
      const config = JSON.stringify({ mcpServers: {
        automateplus: { command: 'node', args: [address.entrypoint],
          env: { AUTOMATEPLUS_AGENT_PORT: String(address.port), AUTOMATEPLUS_AGENT_TOKEN: token } },
      } }, null, 2);
      setConnection({ scope: { session: saved, deviceIds }, config, grantToken: token });
      setMessage('Listening on loopback. Waiting for an authenticated client call.');
    } catch (error) {
      if (mounted.current) setMessage(error instanceof Error ? error.message : 'Agent access could not be started.');
    } finally {
      if (mounted.current) setPending(false);
    }
  };

  const copy = async () => {
    if (!connection) return;
    try {
      await navigator.clipboard.writeText(connection.config);
      setMessage('Client configuration copied.');
    } catch {
      setShowConfig(true);
      setMessage('Clipboard unavailable. Select and copy the client configuration below.');
    }
  };

  const reason = !bridge.hasNativeBridge() ? 'Open AutomatePlus for Windows to enable local agent access.'
    : !session ? 'Create or select the session you want to share.' : undefined;

  return (
    <section className="sprint-workspace workbench-scroll" aria-labelledby="agent-title">
      <header className="sprint-workspace-header">
        <h1 id="agent-title">MCP Integration</h1>
        <p>Share one saved session with a local MCP client. Keep this view open while the client is connected.</p>
      </header>
      <section className="sprint-panel" aria-labelledby="agent-scope-title">
        <h2 id="agent-scope-title">Session access</h2>
        <p>{connection?.scope.session.name ?? session?.name ?? 'No session selected'}</p>
        {connection ? <p className="font-mono break-all">Session ID · {connection.scope.session.id}</p> : null}
        <p>Clients can request generated files. API execution is limited to the saved loopback fixture. Android farm execution uses the devices selected when you enable access.</p>
        <p id="agent-status" role="status">{reason ?? message}</p>
        <div className="flex flex-wrap gap-2">
          {connection ? (
            <>
              <button type="button" className="button-primary" onClick={() => void copy()}>Copy client configuration</button>
              <button type="button" className="button-muted" onClick={() => setShowConfig(!showConfig)} aria-expanded={showConfig}>Show configuration</button>
              <button type="button" className="button-muted" onClick={() => { setConnection(undefined); setShowConfig(false); setMessage('Agent access is off.'); }}>Revoke access</button>
            </>
          ) : (
            <button type="button" className="button-primary" disabled={Boolean(reason) || pending} aria-describedby="agent-status" onClick={() => void enable()}>
              {pending ? 'Enabling access…' : 'Enable agent access'}
            </button>
          )}
        </div>
        {showConfig && connection ? <textarea className="w-full font-mono" rows={10} aria-label="MCP client configuration" readOnly value={connection.config} /> : null}
      </section>
      <section className="sprint-panel" aria-labelledby="agent-tools-title">
        <h2 id="agent-tools-title">Available tool contracts</h2>
        <ul className="grid gap-2 font-mono break-all">
          <li>run_automation_task</li>
          <li>inspect_element_context</li>
          <li>generate_runnable_test_script</li>
          <li>run_load_test</li>
          <li>test_web_page</li>
        </ul>
        <p>The stdio entrypoint requires a local Node.js installation. Six compatibility aliases use the same session scope.</p>
      </section>
    </section>
  );
};
