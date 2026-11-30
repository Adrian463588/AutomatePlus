import React, { useState } from 'react';
import { useAppStore } from '../../store/appStore.js';
import { Play, PlaySquare, Repeat, Zap, Layers, Square, Activity, Download } from 'lucide-react';
import { bridge, MAX_FUNCTIONAL_ITERATIONS } from '../../services/desktopBridge.js';

interface HeaderProps {
  onOpenStressModal: () => void;
  onOpenReleasesModal?: () => void;
}

export const Header: React.FC<HeaderProps> = ({ onOpenStressModal, onOpenReleasesModal }) => {
  const { activeProject, activeSession, sessions, selectSession, isRunning, isRecording, isConnectingRecorder, onlineDemoSessionId, runTest, runLooping, cancelExecution, activeDevice, setActiveTab, feedback, selectedFramework, selectedLanguage } = useAppStore();
  const [loopCount, setLoopCount] = useState('');
  const [showLoopInput, setShowLoopInput] = useState(false);
  const [headless, setHeadless] = useState(true);
  const hasSession = Boolean(activeSession && activeSession.ir.steps.length > 0);
  const maxLoop = activeSession?.platform === 'web' ? 10 : MAX_FUNCTIONAL_ITERATIONS;
  const canLoop = Number.isInteger(Number(loopCount)) && Number(loopCount) > 0 && Number(loopCount) <= maxLoop;
  const canRunApi = hasSession && activeSession?.platform === 'api';
  const canRunWeb = hasSession && activeSession?.platform === 'web' && bridge.getNativeHostStatus().webRecording;
  const canRunNative = canRunWeb && selectedFramework === 'playwright' && ['javascript', 'typescript'].includes(selectedLanguage);
  const busy = isRunning || isRecording || isConnectingRecorder;
  const options = { online: Boolean(activeSession && onlineDemoSessionId === activeSession.id), headless };
  const runReason = canRunApi || canRunWeb ? 'Run the saved actions and assertions' : hasSession
    ? 'Install verified Web packs in Runtime Manager or open Device Farm for Android.'
    : activeSession ? 'Add an action before running.' : 'Create and select a session first';

  const handleStressClick = () => {
    if (activeSession?.platform === 'api') {
      onOpenStressModal();
    } else {
      const apiSession = sessions.find((s) => s.platform === 'api');
      if (apiSession) {
        void selectSession(apiSession.id);
        setActiveTab('api_builder');
        onOpenStressModal();
      } else {
        setActiveTab('api_builder');
      }
    }
  };

  return (
    <header className="app-header select-none">
      <div className="header-brand flex items-center gap-3 min-w-0">
        <div className="header-mark shrink-0" aria-hidden="true">A+</div>
        <div className="min-w-0">
          <div className="text-sm font-bold tracking-wide text-[var(--ap-text)] flex items-center gap-2">
            AutomatePlus
          </div>
          <div className="text-[11px] text-[var(--ap-text-muted)] font-mono truncate">{activeProject?.name ?? 'No project selected'}</div>
        </div>
      </div>


      <div className="header-session flex items-center gap-2 font-mono text-xs min-w-0">
        <Layers className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
        <span className="font-semibold text-[var(--ap-text)] truncate">{activeSession?.name ?? 'No active session'}</span>
        {activeSession?.platform === 'android' && activeDevice && (
          <span className="header-device-chip text-[10px] px-1.5 flex items-center gap-1 shrink-0">
            <Activity className="w-2.5 h-2.5" />{activeDevice}
          </span>
        )}
      </div>

      <div className="header-actions flex items-center gap-2">
        {canRunWeb && <label className="flex min-h-12 items-center gap-2 text-xs">
          <input type="checkbox" checked={!headless} disabled={busy} onChange={(event) => setHeadless(!event.target.checked)} />
          Show browser
        </label>}
        <button
          type="button"
          id="in-app-run-button"
          disabled={busy || !(canRunApi || canRunWeb)}
          onClick={() => void runTest('interactive', options)}
          title={runReason}
          className="button-primary disabled:opacity-50"
        >
          <Play className="w-3.5 h-3.5 fill-current" />
          <span>Run session</span>
        </button>

        <button
          type="button"
          id="native-run-button"
          disabled={busy || !canRunNative}
          onClick={() => void runTest('native', options)}
          title={canRunNative ? 'Run the selected framework' : 'Native generated runs require verified Playwright JavaScript or TypeScript.'}
          className="button-muted disabled:opacity-50"
        >
          <PlaySquare className="w-3.5 h-3.5" />
          <span>Native run</span>
        </button>

        {showLoopInput ? (
          <div className="flex items-center gap-1 bg-slate-950 border border-slate-700 rounded-md p-1">
            <label htmlFor="loop-count" className="sr-only">Loop count</label>
            <input
              id="loop-count"
              type="number"
              min="1"
              max={maxLoop}
              value={loopCount}
              onChange={(event) => setLoopCount(event.target.value)}
              className="w-16 bg-transparent text-xs text-center font-mono text-white focus:outline-none"
            />
            <button
              type="button"
              id="loop-go-button"
              disabled={!canLoop || busy}
              onClick={() => { setShowLoopInput(false); void runLooping(Number(loopCount)); }}
              title={canLoop && !isRunning ? 'Run the requested loop count' : 'Enter a positive loop count while no run is active'}
              className="button-small bg-amber-600 disabled:opacity-50"
            >
              Go
            </button>
            <button
              type="button"
              id="loop-cancel-button"
              onClick={() => { setShowLoopInput(false); setLoopCount(''); }}
              title="Cancel loop run configuration"
              className="button-small bg-slate-700 tactile-active"
            >
              Cancel
            </button>
          </div>
        ) : (
          <button
            type="button"
            id="loop-button"
            disabled={busy || !(canRunApi || canRunWeb)}
            onClick={() => setShowLoopInput(true)}
            title="Provide a loop count"
            className="button-execute bg-slate-800 hover:bg-slate-700 disabled:opacity-50 tactile-active"
          >
            <Repeat className="w-3.5 h-3.5 text-amber-400" />
            <span>Loop</span>
          </button>
        )}

        <button
          type="button"
          disabled={busy}
          onClick={handleStressClick}
          title={
            isRunning
              ? 'Execution in progress'
              : activeSession?.platform === 'api'
                ? 'Provide stress values'
                : 'Open API stress testing'
          }
          className="button-muted disabled:opacity-50 tactile-active"
        >
          <Zap className="w-3.5 h-3.5 text-amber-400" />
          <span>Stress</span>
        </button>

        <button
          type="button"
          id="app-releases-button"
          onClick={onOpenReleasesModal}
          disabled={!onOpenReleasesModal}
          title={onOpenReleasesModal ? 'Open Windows app downloads and release history.' : 'Downloads are unavailable in this view.'}
          className="button-muted tactile-active"
        >
          <Download className="w-3.5 h-3.5 text-cyan-400" />
          <span>Downloads</span>
        </button>

        {isRunning && (
          <button
            type="button"
            onClick={() => void cancelExecution()}
            className="button-execute bg-rose-700 hover:bg-rose-600 tactile-active"
            aria-label="Cancel running operation"
            title="Cancel running operation"
          >
            <Square className="w-3.5 h-3.5 fill-current" />
            <span>Cancel</span>
          </button>
        )}
      </div>

      <div className={`header-feedback feedback-${feedback.kind}`} role="status" aria-live="polite" aria-atomic="true">
        {feedback.message}
      </div>
    </header>
  );
};
