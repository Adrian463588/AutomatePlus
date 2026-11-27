import React, { useEffect, useState } from 'react';
import type { TestRunRecord } from '@automate-plus/persistence';
import { bridge } from '../../services/desktopBridge.js';
import { useAppStore } from '../../store/appStore.js';

export const TestResults: React.FC = () => {
  const session = useAppStore((state) => state.activeSession);
  const lastRun = useAppStore((state) => state.lastRunSummary);
  const lastFarmRun = useAppStore((state) => state.lastFarmSummary);
  const isRunning = useAppStore((state) => state.isRunning);
  const runTest = useAppStore((state) => state.runTest);
  const [history, setHistory] = useState<TestRunRecord[]>();
  const [error, setError] = useState<string>();
  const latest = lastRun?.sessionId === session?.id ? lastRun : undefined;
  const farm = lastFarmRun?.sessionId === session?.id ? lastFarmRun : undefined;
  const canRerun = session?.platform === 'api' && session.ir.steps.length > 0;

  useEffect(() => {
    setHistory(undefined);
    setError(undefined);
    if (!session) return;
    let active = true;
    void bridge.runRepo.getRunsBySessionId(session.id).then((results) => {
      if (active) setHistory(results.slice(-20).reverse());
    }).catch(() => {
      if (active) setError('Saved run history could not be read.');
    });
    return () => { active = false; };
  }, [session?.id, lastRun?.runId]);

  return (
    <section className="sprint-workspace workbench-scroll" aria-labelledby="results-title">
      <header className="sprint-workspace-header">
        <h1 id="results-title">Test Results</h1>
        <p>{session?.name ?? 'Create or select a session to view its results.'}</p>
      </header>
      {session ? (
        <section className="sprint-panel" aria-labelledby="latest-run-title">
          <h2 id="latest-run-title">Latest result</h2>
          {latest ? (
            <>
              <p role="status">{latest.status} · {latest.passedSteps}/{latest.totalSteps} steps passed · {latest.durationMs} ms</p>
              <p className="font-mono break-all">Run ID · {latest.runId}</p>
              {latest.error ? <p>{latest.error}</p> : null}
              {latest.metrics ? <dl>{Object.entries(latest.metrics).map(([name, value]) => (
                <div key={name}><dt>{name === 'lastStatusCode' ? 'HTTP status' : 'Response time (ms)'}</dt><dd>{value}</dd></div>
              ))}</dl> : null}
            </>
          ) : <p>No execution result in this window for this session.</p>}
          {farm ? (
            <p>Farm run {farm.status} · {farm.totalPassedIterations}/{farm.totalPlannedIterations} passed. Open Device Farm for worker evidence.</p>
          ) : null}
          <div>
            <button type="button" className="button-primary" disabled={!canRerun || isRunning}
              title={isRunning ? 'Execution in progress' : !canRerun ? 'Select an API session with a saved request.' : 'Run the current saved API session'}
              onClick={() => void runTest('interactive')}>Run session</button>
          </div>
        </section>
      ) : null}
      {session ? (
        <section className="sprint-panel" aria-labelledby="run-history-title">
          <h2 id="run-history-title">Recent API runs</h2>
          {error ? <p role="alert">{error}</p> : history ? (
            history.length ? <ul className="grid gap-2">{history.map((run) => (
              <li key={run.id} className="sprint-run-row">
                <strong>{run.status}</strong>
                <time dateTime={new Date(run.startedAt).toISOString()}>{new Date(run.startedAt).toLocaleString()}</time>
                <span className="font-mono break-all">{run.id}</span>
              </li>
            ))}</ul> : <p>No saved runs for this session.</p>
          ) : <p role="status">Loading saved runs…</p>}
        </section>
      ) : null}
    </section>
  );
};
