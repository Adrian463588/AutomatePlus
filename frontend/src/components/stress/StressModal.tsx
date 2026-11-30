import React, { useEffect, useRef, useState } from 'react';
import { Play, X } from 'lucide-react';
import { useAppStore } from '../../store/appStore.js';
import { bridge } from '../../services/desktopBridge.js';

const executors = ['constant-vus', 'ramping-vus', 'constant-arrival-rate', 'ramping-arrival-rate', 'shared-iterations', 'per-vu-iterations'];

interface StressModalProps { isOpen: boolean; onClose: () => void; }

export const StressModal: React.FC<StressModalProps> = ({ isOpen, onClose }) => {
  const { activeSession, runK6Stress, isRunning } = useAppStore();
  const [executor, setExecutor] = useState('constant-vus');
  const [targetRps, setTargetRps] = useState('1');
  const [durationSec, setDurationSec] = useState('10');
  const [maxVus, setMaxVus] = useState('1');
  const [vus, setVus] = useState('1');
  const [iterations, setIterations] = useState('10');
  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!isOpen) return; const previous = document.activeElement as HTMLElement | null; const getFocusable = () => Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('input, select, textarea, button, [href], [tabindex]:not([tabindex="-1"])') ?? []).filter((element) => !element.hasAttribute('disabled')); getFocusable()[0]?.focus(); const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') { onClose(); return; } if (event.key !== 'Tab') return; const elements = getFocusable(); if (elements.length === 0) return; const first = elements[0]; const last = elements[elements.length - 1]; if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); } else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); } }; document.addEventListener('keydown', onKeyDown); return () => { document.removeEventListener('keydown', onKeyDown); previous?.focus(); }; }, [isOpen, onClose]);
  if (!isOpen) return null;
  const arrival = executor.endsWith('arrival-rate');
  const fixedIterations = executor.endsWith('iterations');
  const validInteger = (value: string, max: number, min = 1) => Number.isInteger(Number(value)) && Number(value) >= min && Number(value) <= max;
  const valid = validInteger(durationSec, 120, executor.startsWith('ramping') ? 2 : 1) && validInteger(maxVus, 10)
    && validInteger(vus, Number(maxVus)) && (!arrival || validInteger(targetRps, 10))
    && (!fixedIterations || validInteger(iterations, executor === 'per-vu-iterations' ? 1200 / Number(vus) : 1200, executor === 'shared-iterations' ? Number(vus) : 1));
  const ready = bridge.getNativeHostStatus().k6Execution && activeSession?.platform === 'api';
  const launch = async () => {
    if (!valid || !ready) return;
    onClose();
    await runK6Stress({ executor, durationSeconds: Number(durationSec), maxVUs: Number(maxVus), vus: Number(vus), preAllocatedVUs: Number(vus), targetRps: Number(targetRps), iterations: Number(iterations) });
  };
  return (
    <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div ref={dialogRef} className="dialog-card max-w-lg flex flex-col gap-4" role="dialog" aria-modal="true" aria-labelledby="stress-dialog-title">
        <div className="flex items-center justify-between gap-3 border-b border-slate-800 pb-3">
          <h2 id="stress-dialog-title" className="flex items-center gap-2 text-sm font-bold text-white">
            <span>k6 workload</span>
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="min-h-12 min-w-12 grid place-items-center text-slate-400 hover:text-white rounded hover:bg-slate-800 tactile-active"
            aria-label="Close stress dialog"
            title="Close stress dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex flex-col gap-4 text-xs">
          <p className="min-w-0 break-words">{activeSession?.name ?? 'No session selected'} · Saved loopback HTTP request</p>
          <label className="flex flex-col gap-1.5">
            Executor
            <select value={executor} onChange={(event) => setExecutor(event.target.value)} className="field min-h-12">
              {executors.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </label>

          <div className="grid gap-3 sm:grid-cols-3">
            {arrival && <label className="flex flex-col gap-1.5">
              Target iterations/s
              <input required type="number" min="1" max="10" value={targetRps} onChange={(event) => setTargetRps(event.target.value)} className="field min-h-12 w-full" />
            </label>}
            <label className="flex flex-col gap-1.5 text-slate-300 text-xs font-semibold">
              {fixedIterations ? 'Maximum seconds' : 'Duration (seconds)'}
              <input required type="number" min="1" max="120" value={durationSec} onChange={(event) => setDurationSec(event.target.value)} className="field min-h-12 w-full" />
            </label>
            <label className="flex flex-col gap-1.5 text-slate-300 text-xs font-semibold">
              Max VUs
              <input required type="number" min="1" max="10" value={maxVus} onChange={(event) => setMaxVus(event.target.value)} className="field min-h-12 w-full" />
            </label>
            <label className="flex flex-col gap-1.5">
              {arrival ? 'Preallocated VUs' : 'VUs'}
              <input required type="number" min="1" max={maxVus} value={vus} onChange={(event) => setVus(event.target.value)} className="field min-h-12 w-full" />
            </label>
            {fixedIterations && <label className="flex flex-col gap-1.5">
              {executor === 'per-vu-iterations' ? 'Iterations per VU' : 'Total iterations'}
              <input required type="number" min="1" max="1200" value={iterations} onChange={(event) => setIterations(event.target.value)} className="field min-h-12 w-full" />
            </label>}
          </div>

          {!ready && <p role="status">Select an API session and verify Node.js and k6 in Runtime Manager.</p>}
        </div>

        <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
          <button type="button" onClick={onClose} title="Cancel stress configuration" className="button-muted tactile-active">
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void launch()}
            disabled={!valid || isRunning || !ready}
            title={valid && !isRunning && ready ? 'Launch the configured k6 run' : 'Check the workload bounds, runtime and active run.'}
            className="button-execute bg-amber-600 hover:bg-amber-500 disabled:opacity-50 tactile-active"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            <span>Launch k6</span>
          </button>
        </div>
      </div>
    </div>
  );
};
