import { create } from 'zustand';
import { ActionIR, SessionIR } from '@automate-plus/ir-schema';
import { ProjectRecord, SessionRecord } from '@automate-plus/persistence';
import {
  AndroidDeviceInfo,
  CapabilityManifest,
  DeviceGroup,
  DeviceProfile,
  FarmRunSpec,
  GeneratedProject,
  MultiDeviceRunSummary,
  RunLogEvent,
  RunSummary,
} from '@automate-plus/contracts';
import {
  bridge,
  MAX_FUNCTIONAL_ITERATIONS,
  NativeIpcError,
  type NativeLoadOptions,
  type NativeObservedElement,
  type NativeWebOptions,
  type RuntimePreflightSummary,
} from '../services/desktopBridge.js';

export type ActiveTab = 'visual' | 'android' | 'api_builder' | 'device_farm' | 'runtime' | 'mcp' | 'results';
export type FeedbackKind = 'idle' | 'pending' | 'success' | 'error' | 'blocked' | 'cancelled';

export interface UiFeedback {
  kind: FeedbackKind;
  message: string;
}

export type WorkspaceBrowseStatus = 'idle' | 'busy' | 'selected' | 'cancelled' | 'blocked' | 'error';

export interface WorkspaceBrowseState {
  status: WorkspaceBrowseStatus;
  canBrowse: boolean;
  message?: string;
}

export type RuntimePreflightUiStatus = 'idle' | 'busy' | RuntimePreflightSummary['status'];

export interface RuntimePreflightState {
  status: RuntimePreflightUiStatus;
  canCheck: boolean;
  message: string;
  summary?: RuntimePreflightSummary;
}

export interface ApiAssertionDraft {
  action: 'assertStatusCode' | 'assertJsonPath' | 'assertHeader' | 'assertResponseTime';
  expectedValue: string;
  attributeName?: string;
}

interface AppState {
  projects: ProjectRecord[];
  activeProject?: ProjectRecord;
  sessions: SessionRecord[];
  activeSession?: SessionRecord;
  capabilities: CapabilityManifest[];
  selectedFramework: string;
  selectedLanguage: string;
  generatedProject?: GeneratedProject;
  selectedGeneratedFile: string;
  generatedCode: string;
  generationError?: string;
  isRecording: boolean;
  isConnectingRecorder: boolean;
  observedElements: NativeObservedElement[] | undefined;
  onlineDemoSessionId: string | undefined;
  setOnlineDemoSessionId: (id: string | undefined) => void;
  inspectRecording: () => Promise<void>;
  activeRecorderPlatform: 'web' | 'android';
  devices: AndroidDeviceInfo[];
  deviceProfiles: DeviceProfile[];
  deviceGroups: DeviceGroup[];
  selectedDeviceIds: string[];
  primaryDeviceId?: string;
  lastFarmSummary?: MultiDeviceRunSummary;
  deviceDiscoveryMessage: string;
  nativeHostAvailable: boolean;
  nativeHostMessage: string;
  workspaceBrowse: WorkspaceBrowseState;
  runtimePreflight: RuntimePreflightState;
  activeDevice?: string;
  logs: RunLogEvent[];
  isRunning: boolean;
  lastRunSummary?: RunSummary;
  loadSamples: ReadonlyArray<Record<string, number>>;
  isLoadRunning: boolean;
  feedback: UiFeedback;
  activeTab: ActiveTab;

  loadInitialData: () => Promise<void>;
  discoverDevices: () => Promise<void>;
  refreshDevices: () => Promise<void>;
  toggleDeviceSelection: (deviceId: string) => void;
  selectAllDevices: () => void;
  clearDeviceSelection: () => void;
  setPrimaryDevice: (deviceId: string) => void;
  createDeviceGroup: (name: string, deviceIds: string[], primaryDeviceId?: string) => Promise<void>;
  deleteDeviceGroup: (groupId: string) => Promise<void>;
  createProject: (name: string, workspacePath: string) => Promise<boolean>;
  browseWorkspaceFolder: () => Promise<string | undefined>;
  checkRuntimePreflight: () => Promise<void>;
  createSession: (name: string, platform: 'web' | 'android' | 'api') => Promise<void>;
  selectProject: (projectId: string) => Promise<void>;
  selectSession: (sessionId: string) => Promise<void>;
  setActiveDevice: (deviceId: string) => void;
  updateTargetConfig: (targetConfig: SessionIR['targetConfig']) => Promise<void>;
  setFrameworkAndLanguage: (framework: string, language: string) => Promise<void>;
  selectGeneratedFile: (relativePath: string) => void;
  regenerateCode: () => Promise<void>;
  addStep: (step: ActionIR) => Promise<void>;
  loadTemplateSteps: (steps: ActionIR[], targetOptions?: string | { startUrl?: string; appPackage?: string; appActivity?: string }) => Promise<void>;
  saveApiRequest: (request: ActionIR, assertions: ApiAssertionDraft[]) => Promise<void>;
  updateStep: (stepIndex: number, step: ActionIR) => Promise<void>;
  deleteStep: (stepIndex: number) => Promise<void>;
  reorderSteps: (fromIndex: number, toIndex: number) => Promise<void>;
  startRecording: (platform: 'web' | 'android', targetUrl?: string, online?: boolean) => Promise<void>;
  stopRecording: () => Promise<void>;
  startMultiDeviceRecording: () => Promise<void>;
  stopMultiDeviceRecording: () => Promise<void>;
  runTest: (mode: 'interactive' | 'native', options?: NativeWebOptions) => Promise<void>;
  runLooping: (iterations: number) => Promise<void>;
  runK6Stress: (options: NativeLoadOptions) => Promise<void>;
  runFarmTest: (spec: FarmRunSpec) => Promise<void>;
  cancelExecution: () => Promise<void>;
  clearLogs: () => void;
  setFeedback: (feedback: UiFeedback) => void;
  setActiveTab: (tab: ActiveTab) => void;
}

const selectionKey = 'automateplus.desktop.active-session';

function editorTab(platform?: SessionRecord['platform']): ActiveTab {
  return platform === 'api' ? 'api_builder' : platform === 'android' ? 'android' : 'visual';
}

function rememberSelection(projectId: string, sessionId = ''): void {
  try {
    globalThis.localStorage?.setItem(selectionKey, projectId + '/' + sessionId);
  } catch {
    // The selection is optional. Project and session writes report their own failures.
  }
}

const emptyFeedback: UiFeedback = { kind: 'idle', message: 'Waiting for a user action.' };

const initialRuntimeHostState = bridge.getRuntimeHostState();
const initialWorkspaceBrowse: WorkspaceBrowseState = {
  status: 'idle',
  canBrowse: initialRuntimeHostState.mode === 'native',
  message: initialRuntimeHostState.mode === 'native'
    ? undefined
    : 'Native Windows app required for Browse. Enter the full workspace path manually in browser mode.',
};
const initialRuntimePreflight: RuntimePreflightState = {
  status: initialRuntimeHostState.mode === 'native' ? 'idle' : 'blocked',
  canCheck: initialRuntimeHostState.mode === 'native',
  message: initialRuntimeHostState.mode === 'native'
    ? 'Runtime preflight has not been checked.'
    : initialRuntimeHostState.reason ?? 'Runtime preflight is blocked in browser mode.',
};

function nextSteps(steps: ActionIR[]): ActionIR[] {
  return steps.map((step, index) => ({ ...step, stepNumber: index + 1 }));
}

const API_ASSERTION_ACTIONS = new Set<ActionIR['action']>([
  'assertStatusCode',
  'assertJsonPath',
  'assertHeader',
  'assertResponseTime',
]);

const MAX_UI_LOG_EVENTS = 1_000;
const MAX_UI_LOG_MESSAGE_CHARS = 8_192;

function appendRunLog(logs: RunLogEvent[], event: RunLogEvent): { logs: RunLogEvent[] } {
  const boundedEvent = event.message.length > MAX_UI_LOG_MESSAGE_CHARS
    ? {
        ...event,
        message: `${event.message.slice(0, MAX_UI_LOG_MESSAGE_CHARS)}… [log message truncated]`,
      }
    : event;
  const retained = logs.length >= MAX_UI_LOG_EVENTS
    ? logs.slice(-(MAX_UI_LOG_EVENTS - 1))
    : logs;
  return { logs: [...retained, boundedEvent] };
}

export const useAppStore = create<AppState>((set, get) => ({
  projects: [], activeProject: undefined, sessions: [], activeSession: undefined,
  capabilities: [], selectedFramework: '', selectedLanguage: '', generatedProject: undefined,
  selectedGeneratedFile: '', generatedCode: '', generationError: undefined,
  isRecording: false, isConnectingRecorder: false, observedElements: undefined, activeRecorderPlatform: 'web', devices: [],
  onlineDemoSessionId: undefined,
  setOnlineDemoSessionId: (onlineDemoSessionId) => set({ onlineDemoSessionId }),
  deviceProfiles: [], deviceGroups: [], selectedDeviceIds: [], primaryDeviceId: undefined,
  lastFarmSummary: undefined,
  deviceDiscoveryMessage: 'Android discovery requires the native desktop host.',
  nativeHostAvailable: false,
  nativeHostMessage: 'Native Android host is unavailable. Browser mode does not fabricate devices.',
  workspaceBrowse: initialWorkspaceBrowse,
  runtimePreflight: initialRuntimePreflight,
  activeDevice: undefined,
  logs: [], isRunning: false, lastRunSummary: undefined, loadSamples: [], isLoadRunning: false, feedback: emptyFeedback, activeTab: 'visual',

  loadInitialData: async () => {
    try {
      const [capabilities, nativeHostStatus, devices, deviceProfiles, deviceGroups] = await Promise.all([
        Promise.resolve(bridge.getCapabilities()),
        bridge.probeNativeHost(),
        bridge.listAndroidDevices(),
        bridge.listDeviceProfiles(),
        bridge.listDeviceGroups(),
      ]);
      const projects = await bridge.projectRepo.getAll();
      const [projectId, sessionId] = (globalThis.localStorage?.getItem(selectionKey) ?? '').split('/');
      const activeProject = projects.find((item) => item.id === projectId) ?? projects[0];
      const sessions = activeProject ? await bridge.sessionRepo.getByProjectId(activeProject.id) : [];
      const activeSession = sessions.find((item) => item.id === sessionId) ?? sessions[0];
      const defaultPrimary = deviceProfiles.find((device) => device.status === 'device')?.deviceId;

      set({
        projects,
        activeProject,
        sessions,
        activeSession,
        capabilities,
        devices,
        deviceProfiles,
        deviceGroups,
        selectedDeviceIds: deviceProfiles.filter((d) => d.status === 'device').map((d) => d.deviceId),
        primaryDeviceId: defaultPrimary,
        activeDevice: devices.find((device) => device.status === 'device')?.id,
        nativeHostAvailable: nativeHostStatus.available,
        nativeHostMessage: nativeHostStatus.reason,
        deviceDiscoveryMessage: nativeHostStatus.deviceDiscovery
          ? `${devices.length} Android device(s) discovered by the native host.`
          : nativeHostStatus.reason,
        runtimePreflight: nativeHostStatus.available
          ? {
              status: 'idle',
              canCheck: true,
              message: 'Native host is ready. Check the installed runtime packs.',
            }
          : {
              status: 'blocked',
              canCheck: bridge.getRuntimeHostState().mode === 'native',
              message: bridge.getRuntimeHostState().reason ?? nativeHostStatus.reason,
              summary: {
                status: 'blocked',
                checkedAt: Date.now(),
                reason: bridge.getRuntimeHostState().reason ?? nativeHostStatus.reason,
                missingPrerequisites: nativeHostStatus.missingPrerequisites,
              },
            },
        activeTab: editorTab(activeSession?.platform),
        feedback: projects.length === 0
          ? { kind: 'blocked', message: 'Create a project to begin. No project or target is preloaded.' }
          : activeSession ? emptyFeedback : { kind: 'blocked', message: 'Create a session before recording, running, or generating.' },
      });
      if (activeSession) await get().regenerateCode();
    } catch (error) {
      set({ projects: [], activeProject: undefined, sessions: [], activeSession: undefined, devices: [], deviceProfiles: [], capabilities: [], generatedProject: undefined, selectedGeneratedFile: '', generatedCode: '', feedback: { kind: 'blocked', message: `Local storage is unavailable: ${error instanceof Error ? error.message : String(error)}` } });
    }
  },

  discoverDevices: async () => {
    set({ feedback: { kind: 'pending', message: 'Checking for authorized Android devices…' } });
    const nativeHostStatus = await bridge.probeNativeHost();
    const [devices, deviceProfiles] = await Promise.all([
      bridge.listAndroidDevices(),
      bridge.listDeviceProfiles(),
    ]);
    set({
      devices,
      deviceProfiles,
      selectedDeviceIds: deviceProfiles.filter((d) => d.status === 'device').map((d) => d.deviceId),
      primaryDeviceId: deviceProfiles.find((device) => device.status === 'device')?.deviceId,
      activeDevice: devices.find((device) => device.status === 'device')?.id,
      nativeHostAvailable: nativeHostStatus.available,
      nativeHostMessage: nativeHostStatus.reason,
      deviceDiscoveryMessage: nativeHostStatus.deviceDiscovery
        ? `${devices.length} Android device(s) discovered by the native host.`
        : nativeHostStatus.reason,
      feedback: nativeHostStatus.deviceDiscovery
        ? { kind: 'success', message: `${devices.length} Android device(s) discovered.` }
        : { kind: 'blocked', message: nativeHostStatus.reason },
    });
  },

  refreshDevices: async () => {
    await get().discoverDevices();
  },

  toggleDeviceSelection: (deviceId) => {
    const current = get().selectedDeviceIds;
    if (current.includes(deviceId)) {
      set({ selectedDeviceIds: current.filter((id) => id !== deviceId) });
    } else {
      set({ selectedDeviceIds: [...current, deviceId] });
    }
  },

  selectAllDevices: () => {
    set({ selectedDeviceIds: get().deviceProfiles.filter((d) => d.status === 'device').map((d) => d.deviceId) });
  },

  clearDeviceSelection: () => {
    set({ selectedDeviceIds: [] });
  },

  setPrimaryDevice: (deviceId) => {
    set({ primaryDeviceId: deviceId, activeDevice: deviceId });
  },

  createDeviceGroup: async (name, deviceIds, primaryDeviceId) => {
    const group: DeviceGroup = {
      id: crypto.randomUUID(),
      name,
      deviceIds,
      primaryDeviceId,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    try {
      const saved = await bridge.saveDeviceGroup(group);
      set({ deviceGroups: [...get().deviceGroups, saved], feedback: { kind: 'success', message: `Device group “${name}” created.` } });
    } catch (error) {
      set({ feedback: { kind: 'blocked', message: `Device group could not be saved: ${error instanceof Error ? error.message : String(error)}` } });
    }
  },

  deleteDeviceGroup: async (groupId) => {
    try {
      const deleted = await bridge.deleteDeviceGroup(groupId);
      if (deleted) set({ deviceGroups: get().deviceGroups.filter((g) => g.id !== groupId) });
    } catch (error) {
      set({ feedback: { kind: 'blocked', message: `Device group could not be deleted: ${error instanceof Error ? error.message : String(error)}` } });
    }
  },

  browseWorkspaceFolder: async () => {
    if (get().workspaceBrowse.status === 'busy') return undefined;
    if (!bridge.hasNativeBridge()) {
      set({ workspaceBrowse: { status: 'blocked', canBrowse: false, message: 'Native Windows app required for Browse. Enter the full workspace path manually.' } });
      return undefined;
    }

    set({ workspaceBrowse: { status: 'busy', canBrowse: true, message: 'Opening the native folder picker…' } });
    try {
      const result = await bridge.pickDirectory();
      if (result.cancelled) {
        set({ workspaceBrowse: { status: 'cancelled', canBrowse: true, message: 'Folder selection cancelled.' } });
        return undefined;
      }
      set({ workspaceBrowse: { status: 'selected', canBrowse: true, message: 'Workspace folder selected.' } });
      return result.selectedPath;
    } catch (error) {
      const blocked = !bridge.hasNativeBridge()
        || (error instanceof NativeIpcError && ['CAPABILITY_ERROR', 'RUNTIME_MISSING'].includes(error.code));
      set({ workspaceBrowse: {
        status: blocked ? 'blocked' : 'error',
        canBrowse: bridge.hasNativeBridge(),
        message: error instanceof Error ? error.message : String(error),
      } });
      return undefined;
    }
  },

  checkRuntimePreflight: async () => {
    if (get().runtimePreflight.status === 'busy') return;
    if (bridge.getRuntimeHostState().mode === 'browser') {
      const message = 'Runtime preflight is blocked in browser mode. Run the offline native desktop host.';
      set({ runtimePreflight: { status: 'blocked', canCheck: false, message }, feedback: { kind: 'blocked', message } });
      return;
    }

    set({ runtimePreflight: { status: 'busy', canCheck: true, message: 'Checking native runtime catalog, roots, and health…' } });
    try {
      const summary = await bridge.checkRuntimePreflight();
      const feedbackKind: FeedbackKind = summary.status === 'ready'
        ? 'success'
        : summary.status === 'blocked'
          ? 'blocked'
          : summary.status === 'cancelled' ? 'cancelled' : 'error';
      set({
        runtimePreflight: {
          status: summary.status,
          canCheck: bridge.hasNativeBridge(),
          message: summary.reason,
          summary,
        },
        feedback: { kind: feedbackKind, message: summary.reason },
      });
    } catch (error) {
      const message = `Runtime preflight failed: ${error instanceof Error ? error.message : String(error)}`;
      set({
        runtimePreflight: { status: 'error', canCheck: bridge.hasNativeBridge(), message },
        feedback: { kind: 'error', message },
      });
    }
  },

  createProject: async (name, workspacePath) => {
    if (get().isRecording || get().isConnectingRecorder) return false;
    const trimmedName = name.trim();
    const trimmedWorkspace = workspacePath.trim();
    if (!trimmedName || !trimmedWorkspace) {
      set({ feedback: { kind: 'error', message: 'Project name and workspace path are required.' } }); return false;
    }
    const now = Date.now();
    const project: ProjectRecord = { id: crypto.randomUUID(), name: trimmedName, workspacePath: trimmedWorkspace,
      defaultFramework: '', defaultLanguage: '', createdAt: now, updatedAt: now };
    set({ feedback: { kind: 'pending', message: 'Saving project metadata locally…' } });
    try {
      await bridge.projectRepo.save(project);
      rememberSelection(project.id);
      set({ projects: [...get().projects, project], activeProject: project, sessions: [], activeSession: undefined,
        selectedFramework: '', selectedLanguage: '', generatedProject: undefined, selectedGeneratedFile: '', generatedCode: '', feedback: { kind: 'success', message: `Project “${project.name}” created.` } });
      return true;
    } catch (error) {
      set({ feedback: { kind: 'error', message: `Project could not be saved: ${error instanceof Error ? error.message : String(error)}` } });
      return false;
    }
  },

  createSession: async (name, platform) => {
    if (get().isRecording || get().isConnectingRecorder) return;
    const project = get().activeProject;
    const trimmedName = name.trim();
    if (!project) { set({ feedback: { kind: 'blocked', message: 'Create or select a project before creating a session.' } }); return; }
    if (!trimmedName) { set({ feedback: { kind: 'error', message: 'Session name is required.' } }); return; }
    const now = Date.now();
    const sessionId = crypto.randomUUID();
    const session: SessionRecord = { id: sessionId, projectId: project.id, name: trimmedName, platform,
      ir: { id: sessionId, schemaVersion: 2, projectId: project.id, name: trimmedName, platform,
        targetConfig: {}, environmentVariables: {}, steps: [], createdAt: now, updatedAt: now }, createdAt: now, updatedAt: now };
    try {
      await bridge.sessionRepo.save(session);
      rememberSelection(project.id, session.id);
      set({ sessions: [...get().sessions, session], activeSession: session, selectedFramework: '', selectedLanguage: '',
        generatedProject: undefined, selectedGeneratedFile: '', generatedCode: '', activeTab: editorTab(platform),
        feedback: { kind: 'success', message: `Session “${session.name}” created. Add a real target before running.` } });
    } catch (error) {
      set({ feedback: { kind: 'error', message: `Session could not be saved: ${error instanceof Error ? error.message : String(error)}` } });
    }
  },

  selectProject: async (projectId) => {
    if (get().isRecording || get().isConnectingRecorder) return;
    const project = await bridge.projectRepo.getById(projectId); if (!project) return;
    const sessions = await bridge.sessionRepo.getByProjectId(projectId);
    rememberSelection(projectId, sessions[0]?.id);
    set({ activeProject: project, sessions, activeSession: sessions[0], selectedFramework: '', selectedLanguage: '',
      generatedProject: undefined, selectedGeneratedFile: '', generatedCode: '', generationError: undefined, activeTab: editorTab(sessions[0]?.platform),
      feedback: sessions[0] ? emptyFeedback : { kind: 'blocked', message: 'Create a session before recording, running, or generating.' } });
  },

  selectSession: async (sessionId) => {
    if (get().isRecording || get().isConnectingRecorder) return;
    const session = await bridge.sessionRepo.getById(sessionId); if (!session) return;
    if (session.projectId !== get().activeProject?.id) return;
    rememberSelection(session.projectId, session.id);
    set({ activeSession: session, selectedFramework: '', selectedLanguage: '', generatedProject: undefined, selectedGeneratedFile: '', generatedCode: '', generationError: undefined,
      activeTab: editorTab(session.platform), feedback: emptyFeedback });
  },

  setActiveDevice: (deviceId) => set({ activeDevice: deviceId || undefined }),

  updateTargetConfig: async (targetConfig) => {
    const activeSession = get().activeSession; if (!activeSession) return;
    const updatedSession: SessionRecord = { ...activeSession, ir: { ...activeSession.ir, targetConfig, updatedAt: Date.now() }, updatedAt: Date.now() };
    await bridge.sessionRepo.save(updatedSession);
    set({ activeSession: updatedSession, sessions: get().sessions.map((session) => session.id === updatedSession.id ? updatedSession : session), feedback: { kind: 'success', message: 'Target configuration saved.' } });
  },

  setFrameworkAndLanguage: async (framework, language) => {
    const session = get().activeSession;
    const supported = get().capabilities.some((capability) => capability.platform === session?.platform && capability.framework === framework && capability.language === language);
    if (!supported) { set({ generationError: 'CapabilityError: the selected framework/language is not registered for this platform.', feedback: { kind: 'blocked', message: 'That framework/language pair is unavailable for this session.' } }); return; }
    set({ selectedFramework: framework, selectedLanguage: language, generationError: undefined, feedback: { kind: 'pending', message: 'Generating from the current session IR…' } });
    await get().regenerateCode();
  },

  selectGeneratedFile: (relativePath) => {
    const project = get().generatedProject;
    const file = project?.files.find((candidate) => candidate.relativePath === relativePath);
    if (!file) return;
    set({
      selectedGeneratedFile: file.relativePath,
      generatedCode: file.content,
      generationError: undefined,
      feedback: { kind: 'success', message: `Generated file selected: ${file.relativePath}.` },
    });
  },

  regenerateCode: async () => {
    const { activeSession, selectedFramework, selectedLanguage, capabilities } = get();
    if (!activeSession || !selectedFramework || !selectedLanguage) {
      set({ generatedProject: undefined, selectedGeneratedFile: '', generatedCode: '', generationError: undefined });
      return;
    }
    if (!capabilities.some((item) => item.platform === activeSession.platform && item.framework === selectedFramework && item.language === selectedLanguage)) {
      set({ generatedProject: undefined, selectedGeneratedFile: '', generatedCode: '', generationError: 'CapabilityError: no registered generator matches this session.' }); return;
    }
    try {
      const project = await bridge.generateCode(activeSession.ir, selectedFramework, selectedLanguage);
      const entrypoint = project.files.find((file) => file.relativePath === project.entrypoint) ?? project.files[0];
      set({
        generatedProject: project,
        selectedGeneratedFile: entrypoint?.relativePath ?? '',
        generatedCode: entrypoint?.content ?? '',
        generationError: undefined,
        feedback: { kind: 'success', message: `Generated project ready: ${project.files.length} file(s) from the session IR.` },
      });
    } catch (error) {
      set({ generatedProject: undefined, selectedGeneratedFile: '', generatedCode: '', generationError: error instanceof Error ? error.message : String(error), feedback: { kind: 'blocked', message: 'Generation is blocked by the selected capability or session data.' } });
    }
  },

  addStep: async (step) => {
    const activeSession = get().activeSession;
    if (!activeSession) { set({ feedback: { kind: 'blocked', message: 'Create and select a session before adding actions.' } }); return; }
    if (step.platform !== activeSession.platform) { set({ feedback: { kind: 'blocked', message: `The ${step.platform} action cannot be added to a ${activeSession.platform} session.` } }); return; }
    const updatedSession: SessionRecord = { ...activeSession, ir: { ...activeSession.ir, steps: nextSteps([...activeSession.ir.steps, step]), updatedAt: Date.now() }, updatedAt: Date.now() };
    await bridge.sessionRepo.save(updatedSession);
    set({ activeSession: updatedSession, sessions: get().sessions.map((session) => session.id === updatedSession.id ? updatedSession : session), feedback: { kind: 'success', message: 'Action added to the session IR.' } });
    await get().regenerateCode();
  },

  loadTemplateSteps: async (steps, targetOptions) => {
    const activeSession = get().activeSession;
    if (!activeSession) { set({ feedback: { kind: 'blocked', message: 'Create and select a session before loading actions.' } }); return; }
    let targetConfig = { ...activeSession.ir.targetConfig };
    if (typeof targetOptions === 'string') {
      targetConfig.startUrl = targetOptions;
    } else if (targetOptions && typeof targetOptions === 'object') {
      if (targetOptions.startUrl) targetConfig.startUrl = targetOptions.startUrl;
      if (targetOptions.appPackage) targetConfig.appPackage = targetOptions.appPackage;
      if (targetOptions.appActivity) targetConfig.appActivity = targetOptions.appActivity;
    }
    const updatedSession: SessionRecord = {
      ...activeSession,
      ir: { ...activeSession.ir, targetConfig, steps: nextSteps(steps), updatedAt: Date.now() },
      updatedAt: Date.now(),
    };
    await bridge.sessionRepo.save(updatedSession);
    set({ activeSession: updatedSession, sessions: get().sessions.map((session) => session.id === updatedSession.id ? updatedSession : session), feedback: { kind: 'success', message: `Loaded ${steps.length} actions into session IR.` } });
    await get().regenerateCode();
  },

  saveApiRequest: async (request, assertions) => {
    const activeSession = get().activeSession;
    if (!activeSession || activeSession.platform !== 'api') { set({ feedback: { kind: 'blocked', message: 'Select an API session before sending a request.' } }); return; }
    const assertionSteps: ActionIR[] = assertions.filter((item) => item.expectedValue.trim()).map((item, index) => ({
      id: crypto.randomUUID(), schemaVersion: 2, stepNumber: index + 1, platform: 'api', action: item.action,
      attributeName: item.attributeName?.trim() || undefined, expectedValue: item.expectedValue.trim() || undefined,
      assertion: item.action === 'assertJsonPath' && item.attributeName?.trim()
        ? { operator: item.expectedValue.trim() ? 'equals' : 'exists', jsonPath: item.attributeName.trim(), ...(item.expectedValue.trim() ? { expected: item.expectedValue.trim() } : {}) }
        : item.action === 'assertHeader' && item.attributeName?.trim()
          ? { operator: item.expectedValue.trim() ? 'contains' : 'exists', headerName: item.attributeName.trim(), ...(item.expectedValue.trim() ? { expected: item.expectedValue.trim() } : {}) }
          : undefined,
      timeoutMs: 5000, timestamp: Date.now(), optional: false,
    }));
    const previous = activeSession.ir.steps.reduce((index, step, current) => step.action === 'httpRequest' ? current : index, -1);
    const replacementSteps = previous === -1
      ? [...activeSession.ir.steps, request, ...assertionSteps]
      : [
          ...activeSession.ir.steps.slice(0, previous),
          { ...request, id: activeSession.ir.steps[previous].id },
          ...assertionSteps,
          ...activeSession.ir.steps.slice(previous + 1).filter((step) => !API_ASSERTION_ACTIONS.has(step.action)),
        ];
    const updatedSession: SessionRecord = {
      ...activeSession,
      ir: { ...activeSession.ir, steps: nextSteps(replacementSteps), updatedAt: Date.now() },
      updatedAt: Date.now(),
    };
    await bridge.sessionRepo.save(updatedSession);
    set({ activeSession: updatedSession, sessions: get().sessions.map((session) => session.id === updatedSession.id ? updatedSession : session), feedback: { kind: 'success', message: 'Request, assertions, and extraction variables saved to the session IR.' } });
    await get().regenerateCode();
  },

  updateStep: async (stepIndex, step) => {
    const activeSession = get().activeSession; if (!activeSession || stepIndex < 0 || stepIndex >= activeSession.ir.steps.length) return;
    const steps = [...activeSession.ir.steps]; steps[stepIndex] = step;
    const updatedSession: SessionRecord = { ...activeSession, ir: { ...activeSession.ir, steps: nextSteps(steps), updatedAt: Date.now() }, updatedAt: Date.now() };
    await bridge.sessionRepo.save(updatedSession); set({ activeSession: updatedSession, sessions: get().sessions.map((session) => session.id === updatedSession.id ? updatedSession : session) }); await get().regenerateCode();
  },

  deleteStep: async (stepIndex) => {
    const activeSession = get().activeSession; if (!activeSession) return;
    const updatedSession: SessionRecord = { ...activeSession, ir: { ...activeSession.ir, steps: nextSteps(activeSession.ir.steps.filter((_, index) => index !== stepIndex)), updatedAt: Date.now() }, updatedAt: Date.now() };
    await bridge.sessionRepo.save(updatedSession); set({ activeSession: updatedSession, sessions: get().sessions.map((session) => session.id === updatedSession.id ? updatedSession : session), feedback: { kind: 'success', message: 'Action removed from the session IR.' } }); await get().regenerateCode();
  },

  reorderSteps: async (fromIndex, toIndex) => {
    const activeSession = get().activeSession; if (!activeSession || fromIndex < 0 || toIndex < 0 || fromIndex >= activeSession.ir.steps.length || toIndex >= activeSession.ir.steps.length) return;
    const steps = [...activeSession.ir.steps]; const [moved] = steps.splice(fromIndex, 1); if (!moved) return; steps.splice(toIndex, 0, moved);
    const updatedSession: SessionRecord = { ...activeSession, ir: { ...activeSession.ir, steps: nextSteps(steps), updatedAt: Date.now() }, updatedAt: Date.now() };
    await bridge.sessionRepo.save(updatedSession); set({ activeSession: updatedSession, sessions: get().sessions.map((session) => session.id === updatedSession.id ? updatedSession : session), feedback: { kind: 'success', message: 'Action order updated.' } }); await get().regenerateCode();
  },

  startRecording: async (platform, targetUrl, online = false) => {
    const { activeSession, activeDevice } = get();
    if (get().isRecording || get().isConnectingRecorder || get().isRunning) return;
    if (!activeSession) { set({ feedback: { kind: 'blocked', message: 'Create and select a session before recording.' } }); return; }
    if (activeSession.platform !== platform) { set({ feedback: { kind: 'blocked', message: `${activeSession.platform.toUpperCase()} sessions cannot use the ${platform} recorder.` } }); return; }
    if (platform === 'web' && !targetUrl?.trim()) { set({ feedback: { kind: 'blocked', message: 'A user-provided web target URL is required before recording.' } }); return; }
    set({ activeRecorderPlatform: platform, isConnectingRecorder: true, observedElements: undefined, feedback: { kind: 'pending', message: 'Starting recorder…' } });
    try {
      if (platform === 'web') {
        await get().updateTargetConfig({ ...activeSession.ir.targetConfig, startUrl: targetUrl!.trim() });
        const session = get().activeSession;
        if (session?.id !== activeSession.id) throw new Error('The selected Web session changed before recording started.');
        const summary = await bridge.runWebRecording(session.ir, online, async (event) => {
          if (event.type === 'ready') set({ isRecording: true, isConnectingRecorder: false, feedback: { kind: 'success', message: 'Recording actions from the browser window.' } });
          if (event.type === 'action' && get().activeSession?.id === session.id) await get().addStep(event.data);
          if (event.type === 'inspection') set({ observedElements: event.data.elements });
        });
        const kind = summary.status === 'stopped' ? 'success' : summary.status === 'cancelled' ? 'cancelled' : summary.status === 'blocked' ? 'blocked' : 'error';
        set({ isRecording: false, isConnectingRecorder: false, feedback: { kind, message: summary.error ?? (summary.status === 'stopped' ? 'Recording closed. Captured actions are saved.' : `Recording ${summary.status}.`) } });
        return;
      } else {
        if (!activeDevice) throw new Error('Select an authorized Android device discovered by the native host before recording.');
        await bridge.startAndroidRecording(activeSession.ir, [activeDevice], activeDevice);
      }
      set({ isRecording: true, isConnectingRecorder: false, feedback: { kind: 'success', message: 'Recorder is active. Actions in the canvas will be recorded.' } });
    } catch (error) { set({ isRecording: false, isConnectingRecorder: false, feedback: { kind: 'blocked', message: `Recording blocked: ${error instanceof Error ? error.message : String(error)}` } }); }
  },

  stopRecording: async () => {
    if (get().activeRecorderPlatform === 'web') {
      await bridge.controlWebRecording('stop').catch((error: Error) => set({ feedback: { kind: 'error', message: error.message } }));
      return;
    }
    await bridge.stopRecording();
    set({ isRecording: false, feedback: { kind: 'cancelled', message: 'Recording stopped.' } });
  },

  inspectRecording: async () => {
    await bridge.controlWebRecording('inspect').catch((error: Error) => set({ feedback: { kind: 'error', message: error.message } }));
  },

  startMultiDeviceRecording: async () => {
    const { activeSession, selectedDeviceIds, primaryDeviceId } = get();
    if (!activeSession || activeSession.platform !== 'android') {
      set({ feedback: { kind: 'blocked', message: 'Select an Android session before starting multi-device recording.' } });
      return;
    }
    if (selectedDeviceIds.length < 2) {
      set({ feedback: { kind: 'blocked', message: 'Select at least two authorized devices for primary/follower recording.' } });
      return;
    }
    const resolvedPrimary = primaryDeviceId && selectedDeviceIds.includes(primaryDeviceId) ? primaryDeviceId : selectedDeviceIds[0];
    if (!resolvedPrimary) {
      set({ feedback: { kind: 'blocked', message: 'Choose a primary device before recording.' } });
      return;
    }
    try {
      await bridge.startAndroidRecording(activeSession.ir, selectedDeviceIds, resolvedPrimary);
      set({ isRecording: true, primaryDeviceId: resolvedPrimary, activeDevice: resolvedPrimary, feedback: { kind: 'success', message: `Primary/follower recording started across ${selectedDeviceIds.length} authorized devices.` } });
    } catch (error) {
      set({ isRecording: false, feedback: { kind: 'blocked', message: `Recording blocked: ${error instanceof Error ? error.message : String(error)}` } });
    }
  },

  stopMultiDeviceRecording: async () => {
    await bridge.stopRecording();
    set({ isRecording: false, feedback: { kind: 'cancelled', message: 'Multi-device recording stopped.' } });
  },

  runTest: async (mode, options) => {
    const { activeSession, selectedFramework, selectedLanguage, isRunning } = get();
    if (isRunning) return;
    if (!activeSession) { set({ feedback: { kind: 'blocked', message: 'Create and select a session before running.' } }); return; }
    if (activeSession.ir.steps.length === 0) { set({ feedback: { kind: 'blocked', message: 'Add at least one user-created action before running.' } }); return; }
    if (mode === 'native' && (!selectedFramework || !selectedLanguage)) { set({ feedback: { kind: 'blocked', message: 'Select a registered framework and language before a native run.' } }); return; }
    set({ isRunning: true, feedback: { kind: 'pending', message: mode === 'native' ? 'Native run requested; waiting for host runtime evidence…' : 'Interactive run requested…' } });
    const onLog = (event: RunLogEvent) => set((state) => appendRunLog(state.logs, event));
    try {
      const summary = mode === 'interactive' ? await bridge.runInteractiveTest(activeSession.ir, onLog, undefined, options) : await bridge.runNativeTest(activeSession.ir, selectedFramework, selectedLanguage, onLog, options);
      const kind: FeedbackKind = summary.status === 'passed' ? 'success' : summary.status === 'cancelled' || summary.status === 'stopped' ? 'cancelled' : summary.status === 'blocked' ? 'blocked' : 'error';
      set({ lastRunSummary: summary, isRunning: false, feedback: { kind, message: summary.error ?? `Run finished: ${summary.status}.` } });
    } catch (error) { const message = error instanceof Error ? error.message : String(error); onLog({ timestamp: Date.now(), type: 'error', message }); set({ isRunning: false, feedback: { kind: 'error', message: `Run failed: ${message}` } }); }
  },

  runLooping: async (iterations) => {
    const { activeSession, isRunning } = get();
    if (isRunning) return;
    if (!activeSession || !Number.isInteger(iterations) || iterations < 1 || iterations > MAX_FUNCTIONAL_ITERATIONS) {
      set({ feedback: { kind: 'blocked', message: `Select a session and enter a loop count from 1 to ${MAX_FUNCTIONAL_ITERATIONS}.` } }); return;
    }
    set({ isRunning: true, feedback: { kind: 'pending', message: 'Loop run requested…' } });
    const onLog = (event: RunLogEvent) => set((state) => appendRunLog(state.logs, event));
    try {
      if (activeSession.platform === 'web') {
        const summary = await bridge.runNativeTest(
          activeSession.ir, 'playwright', 'typescript', onLog,
          { iterations, online: get().onlineDemoSessionId === activeSession.id },
        );
        const kind = summary.status === 'passed' ? 'success' : summary.status === 'cancelled' ? 'cancelled' : summary.status === 'blocked' ? 'blocked' : 'error';
        set({ lastRunSummary: summary, isRunning: false, feedback: { kind, message: summary.error ?? `Native loop ${summary.status}.` } });
        return;
      }
      const summary = await bridge.runLooping(activeSession.ir, iterations, onLog);
      set({
        isRunning: false,
        feedback: {
          kind: summary.status === 'passed' ? 'success' : summary.status === 'blocked' ? 'blocked'
            : summary.status === 'cancelled' ? 'cancelled' : 'error',
          message: `Loop ${summary.status}: ${summary.successfulIterations}/${summary.totalIterations} iterations passed, ${summary.failedIterations} failed.`,
        },
      });
    } catch (error) {
      set({ isRunning: false, feedback: { kind: 'error', message: `Loop failed: ${error instanceof Error ? error.message : String(error)}` } });
    }
  },

  runK6Stress: async (options) => {
    const { activeSession, isRunning } = get();
    if (isRunning) return;
    if (!activeSession || activeSession.platform !== 'api') { set({ feedback: { kind: 'blocked', message: 'Select an API session with a saved loopback request.' } }); return; }
    set({ isRunning: true, isLoadRunning: true, lastRunSummary: undefined, loadSamples: [], activeTab: 'results', feedback: { kind: 'pending', message: 'Preparing native k6…' } });
    const onLog = (event: RunLogEvent) => set((state) => {
      if (event.type === 'state') return { ...appendRunLog(state.logs, event), feedback: { kind: 'pending', message: 'k6 process is running.' } };
      if (event.type !== 'metric' || event.data?.live !== 1) return appendRunLog(state.logs, event);
      const sample = Object.fromEntries(Object.entries(event.data).filter((item): item is [string, number] => typeof item[1] === 'number'));
      return { loadSamples: [...state.loadSamples.slice(-29), sample] };
    });
    try {
      const summary = await bridge.runK6Stress(activeSession.ir, options, onLog);
      const kind = summary.status === 'passed' ? 'success' : summary.status === 'cancelled' ? 'cancelled' : summary.status === 'blocked' ? 'blocked' : 'error';
      set({ lastRunSummary: summary, isRunning: false, isLoadRunning: false, feedback: { kind, message: summary.error ?? `k6 ${summary.status}.` } });
    }
    catch (error) { set({ isRunning: false, isLoadRunning: false, feedback: { kind: 'blocked', message: `k6 blocked: ${error instanceof Error ? error.message : String(error)}` } }); }
  },

  runFarmTest: async (spec) => {
    const { activeSession, isRunning } = get();
    if (isRunning) return;
    if (!activeSession) { set({ feedback: { kind: 'blocked', message: 'Create and select a session before launching a farm test.' } }); return; }
    if (activeSession.platform !== 'android') { set({ feedback: { kind: 'blocked', message: 'Farm replay requires an Android session.' } }); return; }
    if (activeSession.ir.steps.length === 0) { set({ feedback: { kind: 'blocked', message: 'Add at least one user-created action before launching farm replay.' } }); return; }
    if (!spec.deviceIds?.length && !spec.deviceGroupId) { set({ feedback: { kind: 'blocked', message: 'Select at least one authorized device or device group.' } }); return; }
    const selectedProfiles = spec.deviceIds?.map((deviceId) => get().deviceProfiles.find((profile) => profile.deviceId === deviceId));
    if (selectedProfiles?.some((profile) => !profile || profile.status !== 'device')) {
      set({ feedback: { kind: 'blocked', message: 'Every farm device must be present and authorized in the latest native discovery snapshot.' } }); return;
    }
    const requestedIterations = spec.strategy === 'split-iterations' ? spec.totalIterations : spec.iterationsPerDevice;
    if (requestedIterations === undefined || !Number.isInteger(requestedIterations) || requestedIterations < 1 || !Number.isInteger(spec.maxParallelDevices) || spec.maxParallelDevices < 1 || !Number.isInteger(spec.iterationDelayMs) || spec.iterationDelayMs < 0) {
      set({ feedback: { kind: 'blocked', message: 'Farm iterations, parallelism, and delay must be valid values.' } }); return;
    }
    set({ isRunning: true, feedback: { kind: 'pending', message: `Launching multi-device farm replay (${spec.strategy})…` } });
    const onLog = (event: RunLogEvent) => set((state) => appendRunLog(state.logs, event));
    try {
      const summary = await bridge.runFarmTest(
        activeSession.ir,
        spec,
        onLog,
        (progress) => {
          set({ lastFarmSummary: progress });
        },
      );
      set({
        lastFarmSummary: summary,
        isRunning: false,
        feedback: {
          kind: summary.status === 'passed' ? 'success' : summary.status === 'cancelled' ? 'cancelled' : summary.status === 'blocked' ? 'blocked' : 'error',
          message: summary.errorSummary ?? `Farm run ${summary.status}: ${summary.totalPassedIterations}/${summary.totalPlannedIterations} iterations passed across ${summary.deviceRuns.length} devices.`,
        },
      });
    } catch (error) {
      set({ isRunning: false, feedback: { kind: 'error', message: `Farm test failed: ${error instanceof Error ? error.message : String(error)}` } });
    }
  },

  cancelExecution: async () => {
    try {
      await bridge.cancelExecution();
      if (get().isRecording) await get().stopRecording();
    } catch (error) {
      set({ feedback: { kind: 'error', message: `Cancellation failed: ${error instanceof Error ? error.message : String(error)}` } });
    }
  },

  clearLogs: () => set({ logs: [] }),
  setFeedback: (feedback) => set({ feedback }),
  setActiveTab: (activeTab) => {
    if (activeTab === 'visual' || activeTab === 'android' || activeTab === 'api_builder') {
      const matched = get().sessions.find((item) => editorTab(item.platform) === activeTab);
      if (matched && editorTab(get().activeSession?.platform) !== activeTab && !get().isRecording) {
        void get().selectSession(matched.id);
        return;
      }
    }
    set({ activeTab });
  },
}));
