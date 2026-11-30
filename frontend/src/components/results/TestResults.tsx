import React, { useEffect, useState } from 'react';
import type { TestRunRecord } from '@automate-plus/persistence';
import { bridge } from '../../services/desktopBridge.js';
import { useAppStore } from '../../store/appStore.js';

const metricLabels: Record<string, string> = {
  lastStatusCode: 'HTTP status', lastResponseTimeMs: 'Response time (ms)',
  totalRequests: 'HTTP requests', actualRps: 'HTTP requests/s', iterations: 'Iterations',
  iterationRate: 'Iterations/s', activeVUs: 'Active VUs', observedMaxVUs: 'Maximum VUs',
  durationSeconds: 'k6 duration (s)', p50LatencyMs: 'Median latency (ms)',
  p90LatencyMs: 'p90 latency (ms)', p95LatencyMs: 'p95 latency (ms)', p99LatencyMs: 'p99 latency (ms)',
  averageLatencyMs: 'Average latency (ms)', minLatencyMs: 'Minimum latency (ms)', maxLatencyMs: 'Maximum latency (ms)',
  errorRate: 'HTTP failure rate', checkRate: 'Check pass rate', droppedIterations: 'Dropped iterations',
  bytesSent: 'Bytes sent', bytesReceived: 'Bytes received',
  completedIterations: 'Completed iterations', passedIterations: 'Passed iterations',
};
const metricFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 });

function IntervalChart({ samples, metric, label }: { samples: ReadonlyArray<Record<string, number>>; metric: string; label: string }) {
  const points = samples.flatMap((sample) => typeof sample[metric] === 'number' ? [sample[metric]] : []);
  const peak = Math.max(1, ...points);
  const current = points.at(-1);
  return <div className="min-w-0 border-t border-slate-800 pt-3">
    <p>{label} <strong className="font-mono">{current === undefined ? 'Collecting…' : metricFormat.format(current)}</strong></p>
    {points.length > 0 && <div className="flex h-16 items-end gap-0.5" aria-hidden="true">
      {points.map((value, index) => <span className="min-w-0 flex-1 bg-cyan-700" key={index} style={{ height: `${100 * value / peak}%` }} />)}
    </div>}
  </div>;
}

export const TestResults: React.FC = () => {
  const session = useAppStore((state) => state.activeSession);
  const lastRun = useAppStore((state) => state.lastRunSummary);
  const lastFarmRun = useAppStore((state) => state.lastFarmSummary);
  const isRunning = useAppStore((state) => state.isRunning);
  const isLoadRunning = useAppStore((state) => state.isLoadRunning);
  const loadSamples = useAppStore((state) => state.loadSamples);
  const runTest = useAppStore((state) => state.runTest);
  const [history, setHistory] = useState<TestRunRecord[]>();
  const [error, setError] = useState<string>();
  const latest = lastRun?.sessionId === session?.id ? lastRun : undefined;
  const farm = lastFarmRun?.sessionId === session?.id ? lastFarmRun : undefined;
  const allowOnline = useAppStore((state) => state.onlineDemoSessionId === session?.id);
  const canRerun = Boolean(session?.ir.steps.length && (session.platform === 'api' || session.platform === 'web' && bridge.getNativeHostStatus().webRecording));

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
      {session?.platform === 'api' && isLoadRunning && <section className="sprint-panel" aria-label="Native load monitoring">
        <h2>k6 live samples</h2>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <IntervalChart samples={loadSamples} metric="actualRps" label="HTTP requests/s" />
          <IntervalChart samples={loadSamples} metric="averageLatencyMs" label="Interval mean latency (ms)" />
          <IntervalChart samples={loadSamples} metric="activeVUs" label="Active VUs" />
          <IntervalChart samples={loadSamples} metric="errorRate" label="HTTP failure rate" />
        </div>
      </section>}
      {session ? (
        <section className="sprint-panel" aria-labelledby="latest-run-title">
          <h2 id="latest-run-title">Latest result</h2>
          {latest ? (
            <>
              <p role="status">{latest.status} · {typeof latest.metrics?.totalRequests === 'number'
                ? `${latest.metrics.totalRequests} HTTP requests`
                : `${latest.passedSteps}/${latest.totalSteps} steps passed`} · {latest.durationMs} ms</p>
              <p className="font-mono break-all">Run ID · {latest.runId}</p>
              {typeof latest.exitCode === 'number' && <p>Process exit code · {latest.exitCode}</p>}
              {latest.artifactDirectory && <p className="break-all">Evidence · <code>{latest.artifactDirectory}</code></p>}
              {latest.error ? <p>{latest.error}</p> : null}
              {latest.metrics ? <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3 xl:grid-cols-4">{Object.entries(latest.metrics).map(([name, value]) => (
                <div className="border-t border-slate-800 py-2" key={name}><dt>{metricLabels[name] ?? name}</dt><dd className="font-mono">{metricFormat.format(value)}</dd></div>
              ))}</dl> : null}
            </>
          ) : <p role="status">{isRunning ? 'Collecting native execution results…' : 'No execution result in this window for this session.'}</p>}
          {farm ? (
            <p>Farm run {farm.status} · {farm.totalPassedIterations}/{farm.totalPlannedIterations} passed. Open Device Farm for worker evidence.</p>
          ) : null}
          <div>
            <button type="button" className="button-primary" disabled={!canRerun || isRunning}
              title={isRunning ? 'Execution in progress' : !canRerun ? 'Select a session with runnable actions.' : 'Run the current saved session'}
              onClick={() => void runTest('interactive', { online: allowOnline })}>Run session</button>
          </div>
        </section>
      ) : null}
      {session ? (
        <section className="sprint-panel" aria-labelledby="run-history-title">
          <h2 id="run-history-title">Recent runs</h2>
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
