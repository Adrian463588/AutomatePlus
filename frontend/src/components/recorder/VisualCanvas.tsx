import React, { useEffect, useState } from 'react';
import { Circle, Plus, Square } from 'lucide-react';
import { type ActionType, type LocatorStrategy } from '@automate-plus/ir-schema';
import { useAppStore } from '../../store/appStore.js';
import { bridge } from '../../services/desktopBridge.js';
import { Button, Field, Select, StatusMessage } from '../common/UiPrimitives.js';
import { ActionTimeline } from './ActionTimeline.js';
import { DeviceFarmPanel } from './DeviceFarmPanel.js';

export const VisualCanvas: React.FC<{ platform: 'web' | 'android' }> = ({ platform }) => {
  const { activeSession: selectedSession, activeDevice, devices, isRecording, isConnectingRecorder, isRunning, observedElements, inspectRecording, onlineDemoSessionId, setOnlineDemoSessionId, startRecording, stopRecording, addStep, updateTargetConfig, setActiveTab } = useAppStore();
  const activeSession = selectedSession?.platform === platform ? selectedSession : undefined;
  const [target, setTarget] = useState('');
  const [activity, setActivity] = useState('');
  const [action, setAction] = useState<ActionType>('navigate');
  const [strategy, setStrategy] = useState<LocatorStrategy>('role');
  const [locator, setLocator] = useState('');
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const isAndroid = platform === 'android';
  const noLocator = ['navigate', 'assertUrl', 'back', 'home', 'enter', 'sleep'].includes(action);
  const needsValue = ['fill', 'navigate', 'assertUrl', 'assertText', 'assertValue', 'sleep'].includes(action);
  const effectiveValue = action === 'navigate' ? value.trim() || target.trim() : value;
  const ready = Boolean(activeSession && !busy && !isRecording && (noLocator || locator.trim()) && (!needsValue || effectiveValue.trim()));
  const host = bridge.getNativeHostStatus();
  const selectedDevice = devices.find((device) => device.id === activeDevice && device.status === 'device');
  const recordingReason = !activeSession ? 'Create a project and session first.'
    : !target.trim() ? `Enter the ${isAndroid ? 'application package' : 'target URL'} first.`
        : isAndroid && !selectedDevice ? 'Select an authorized Android device.'
          : !(isAndroid ? host.androidRecording : host.webRecording) ? 'Review verified recorder packs in Runtime Manager.' : '';
  const allowOnline = Boolean(activeSession && onlineDemoSessionId === activeSession.id);

  useEffect(() => {
    setTarget(isAndroid ? activeSession?.ir.targetConfig.appPackage ?? '' : activeSession?.ir.targetConfig.startUrl ?? '');
    setActivity(activeSession?.ir.targetConfig.appActivity ?? '');
    setAction(isAndroid ? 'tap' : 'navigate');
    setStrategy(isAndroid ? 'accessibilityId' : 'role');
    setLocator(''); setValue(''); setError('');
  }, [activeSession?.id, platform]);

  const saveTarget = async () => {
    if (!activeSession) return;
    try {
      const targetConfig = isAndroid
        ? { appPackage: target.trim() || undefined, appActivity: activity.trim() || undefined }
        : { startUrl: target.trim() || undefined };
      if (Object.entries(targetConfig).some(([key, value]) => activeSession.ir.targetConfig[key as keyof typeof activeSession.ir.targetConfig] !== value)) {
        await updateTargetConfig({ ...activeSession.ir.targetConfig, ...targetConfig });
      }
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
  };

  const submitAction = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!ready || !activeSession) return;
    setBusy(true); setError('');
    try {
      if (action === 'navigate' || action === 'assertUrl') {
        const parsed = new URL(effectiveValue);
        if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Enter a complete HTTP or HTTPS URL.');
      }
      if (action === 'sleep' && (!Number.isInteger(Number(value)) || Number(value) < 1 || Number(value) > 600000)) throw new Error('Sleep duration must be an integer between 1 and 600000 ms.');
      await addStep({
        id: crypto.randomUUID(), schemaVersion: 2, stepNumber: activeSession.ir.steps.length + 1,
        platform: isAndroid ? 'android' : 'web', action,
        locators: noLocator ? undefined : [{ strategy, value: locator.trim(), score: 0 }],
        value: action === 'navigate' || action === 'fill' ? effectiveValue : undefined,
        expectedValue: ['assertUrl', 'assertText', 'assertValue'].includes(action) ? effectiveValue : undefined,
        timeoutMs: action === 'sleep' ? Number(value) : 5000, timestamp: Date.now(), optional: false,
      });
      setLocator(''); setValue('');
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { setBusy(false); }
  };

  const actionTypes = isAndroid
    ? ['tap', 'fill', 'assertVisible', 'assertText', 'back', 'home', 'enter', 'sleep']
    : ['navigate', 'click', 'fill', 'assertVisible', 'assertText', 'assertValue', 'assertUrl'];
  const locatorTypes = isAndroid
    ? ['accessibilityId', 'resourceId', 'text', 'xpath']
    : ['role', 'testId', 'id', 'label', 'text', 'css', 'xpath'];

  return (
    <section className="visual-panel flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden border-r border-slate-800" aria-label="Recorder and action editor">
      <div className="recorder-form overflow-y-auto">
        <div className="flex flex-col gap-2">
          <h2>{isAndroid ? 'Android automation' : 'Web automation'}</h2>
          <p className="recorder-hint">{activeSession ? 'Set a target, record or add actions, then choose a framework in Generated code.' : 'Create a project and session in Workspace.'}</p>
        </div>
        <>
            <Field id={isAndroid ? 'android-application-package' : 'web-recording-target-url'} label={isAndroid ? 'Android application package' : 'Target URL'} type={isAndroid ? 'text' : 'url'} value={target} disabled={!activeSession || isRecording || isConnectingRecorder} title={!activeSession ? 'Create a session to configure its target.' : undefined} onChange={(event) => setTarget(event.target.value)} onBlur={() => void saveTarget()} hint={isAndroid ? 'Use the installed application package.' : 'Use loopback or an authorized demo origin.'} />
            {isAndroid ? <Field id="android-application-activity" label="Android launch activity" value={activity} disabled={!activeSession} title={!activeSession ? 'Create an Android session first.' : undefined} onChange={(event) => setActivity(event.target.value)} onBlur={() => void saveTarget()} hint="Use the target application's launch activity (relative or fully qualified)." /> : null}
            {!isAndroid && activeSession && <label className="flex min-h-12 items-center gap-2">
              <input type="checkbox" checked={allowOnline} disabled={isRecording || isConnectingRecorder || isRunning}
                onChange={(event) => setOnlineDemoSessionId(event.target.checked ? activeSession.id : undefined)} />
              Enable authorized online demos
            </label>}
            <div className="recorder-actions" aria-busy={isConnectingRecorder}>
              {isRecording && activeSession ? (
                <>
                  <Button onClick={() => void stopRecording()}><Square className="h-4 w-4" aria-hidden="true" />Stop recording</Button>
                  {!isAndroid && <Button onClick={() => void inspectRecording()}>Inspect page</Button>}
                </>
              ) : (
                <Button disabled={Boolean(recordingReason) || isConnectingRecorder || isRunning} disabledReason={recordingReason || (isRunning ? 'Wait for the current run to finish.' : undefined)} onClick={() => void startRecording(isAndroid ? 'android' : 'web', isAndroid ? undefined : target, allowOnline)}><Circle className="h-4 w-4" aria-hidden="true" />{isConnectingRecorder ? 'Opening browser…' : 'Start recorder'}</Button>
              )}
              <Button onClick={() => setActiveTab('runtime')}>Review runtimes</Button>
            </div>
            {recordingReason && <p className="recorder-hint" role="status">{recordingReason}</p>}
            {!isAndroid && observedElements && <details open className="min-w-0">
              <summary className="flex min-h-12 items-center cursor-pointer">Inspected elements ({observedElements.length})</summary>
              {observedElements.length > 0 ? <ul className="max-h-64 overflow-auto">
                {observedElements.map((element, index) => <li key={index} className="border-t border-slate-800 py-2">
                  <p>{[element.role ?? element.tagName, element.label ?? element.text].filter(Boolean).join(' · ')}</p>
                  {element.locators.map((locator, i) => <code key={i} className="block break-all">{locator.strategy} {locator.value}</code>)}
                </li>)}
              </ul> : <p role="status">No supported controls observed in the current page.</p>}
            </details>}
            <form onSubmit={(event) => void submitAction(event)} aria-busy={busy} className="flex flex-col gap-4">
              <div className="recorder-form-row">
                <Select id="action-type" label="Action" value={action} disabled={!activeSession || busy} title={!activeSession ? 'Create a session first.' : 'Choose an action to add.'} onChange={(event) => { setAction(event.target.value as ActionType); setError(''); }} options={actionTypes.map((item) => ({ value: item, label: item }))} />
                {!noLocator && <Select id="locator-strategy" label="Locator strategy" value={strategy} onChange={(event) => setStrategy(event.target.value as LocatorStrategy)} options={locatorTypes.map((item) => ({ value: item, label: item }))} />}
              </div>
              {!noLocator && <Field id="action-locator" label="Element locator" value={locator} onChange={(event) => setLocator(event.target.value)} hint="Enter a selector observed on the real target. Recorded candidates are ranked automatically." />}
              {needsValue && <Field id="action-value" label={action === 'sleep' ? 'Duration (ms)' : action.startsWith('assert') ? 'Expected value' : 'Action value'} value={value} onChange={(event) => setValue(event.target.value)} hint={action === 'navigate' ? 'Leave empty to use Target URL.' : undefined} />}
              {error && <StatusMessage tone="error">{error}</StatusMessage>}
              <div className="recorder-actions">
                <Button type="submit" variant="primary" busy={busy} disabled={!ready} disabledReason={!activeSession ? 'Create a session first.' : 'Complete the action fields before adding it.'}><Plus className="h-4 w-4" aria-hidden="true" />Add action</Button>
              </div>
            </form>
          </>
      </div>
      {isAndroid && activeSession ? <DeviceFarmPanel /> : null}
      {activeSession ? <ActionTimeline /> : null}
    </section>
  );
};
