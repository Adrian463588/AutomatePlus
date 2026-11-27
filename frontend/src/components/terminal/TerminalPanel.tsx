import React, { useRef, useEffect, useState } from 'react';
import { useAppStore } from '../../store/appStore.js';
import {
  Terminal as TerminalIcon,
  Trash2,
  CheckCircle,
  XCircle,
  Activity,
  ChevronDown,
} from 'lucide-react';

export const TerminalPanel: React.FC = () => {
  const { logs, isRunning, clearLogs, lastRunSummary } = useAppStore();
  const [expanded, setExpanded] = useState(false);
  const output = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (expanded && output.current) output.current.scrollTop = output.current.scrollHeight;
  }, [logs, expanded]);

  return (
    <section tabIndex={-1} className={`terminal-panel ${expanded ? '' : 'terminal-panel--collapsed'} bg-slate-950 border-t border-slate-800 flex flex-col font-mono text-xs select-text`} aria-labelledby="terminal-title">
      {/* Header Bar */}
      <div className="h-7 bg-slate-900 px-3 flex items-center justify-between border-b border-slate-800 select-none">
        <div className="flex items-center gap-3">
          <button type="button" className="flex min-h-12 items-center gap-2 font-semibold text-slate-300" onClick={() => setExpanded(!expanded)} aria-expanded={expanded} aria-controls="terminal-output">
            <TerminalIcon className="w-3.5 h-3.5 text-cyan-400" />
            <span id="terminal-title">Execution log</span>
            <ChevronDown size={14} aria-hidden="true" />
          </button>
          {isRunning && (
            <span className="flex items-center gap-1 text-[10px] text-amber-400 font-bold animate-pulse">
              <Activity className="w-3 h-3 animate-spin" /> RUNNING...
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {lastRunSummary && (
              <div className="flex items-center gap-1.5 text-[10px]" role="status" aria-live="polite">
              {lastRunSummary.status === 'passed' ? (
                <span className="text-emerald-400 flex items-center gap-1 font-bold">
                  <CheckCircle className="w-3 h-3" /> PASSED
                </span>
              ) : lastRunSummary.status === 'blocked' ? (
                <span className="text-amber-300 flex items-center gap-1 font-bold">BLOCKED</span>
              ) : lastRunSummary.status === 'cancelled' || lastRunSummary.status === 'stopped' ? (
                <span className="text-slate-300">CANCELLED</span>
              ) : (
                <span className="text-rose-400 flex items-center gap-1 font-bold">
                  <XCircle className="w-3 h-3" /> FAILED
                </span>
              )}
              <span className="text-slate-500">
                ({lastRunSummary.passedSteps}/{lastRunSummary.totalSteps})
              </span>
            </div>
          )}

          <button
            type="button"
            onClick={clearLogs}
            className="min-h-12 min-w-12 p-1 text-slate-400 hover:text-white rounded hover:bg-slate-800 tactile-active flex items-center justify-center"
            title="Clear Terminal Output"
            aria-label="Clear terminal output"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Logs Scroll Area */}
      <div ref={output} id="terminal-output" hidden={!expanded} className="flex-1 p-3 overflow-y-auto space-y-1 bg-slate-950 text-slate-300">
        {logs.length === 0 ? (
          <div className="text-slate-400">No execution output.</div>
        ) : (
          logs.map((log, index) => {
            const timeStr = new Date(log.timestamp).toLocaleTimeString();
            let color = 'text-slate-300';
            if (log.type === 'step_pass') color = 'text-emerald-400';
            if (log.type === 'step_fail') color = 'text-rose-400 font-bold';
            if (log.type === 'metric') color = 'text-amber-300 font-semibold';
            if (log.type === 'stderr') color = 'text-rose-400';

            return (
              <div key={index} className={`flex items-start gap-2 ${color}`}>
                <span className="text-slate-600 shrink-0 select-none">[{timeStr}]</span>
                <span className="leading-snug break-all">{log.message}</span>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
};
