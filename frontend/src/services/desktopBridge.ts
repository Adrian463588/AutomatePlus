import { GeneratorFactory } from '@automate-plus/generators';
import {
  DeviceGroupRepository,
  DeviceRepository,
  FarmRunRepository,
  ProjectRepository,
  RunRepository,
  SessionRepository,
} from '@automate-plus/persistence/browser';
import { PlaywrightCdpBrowserTransport, WebRecorder } from '@automate-plus/recorder-web';
import type {
  AndroidDeviceInfo,
  CapabilityManifest,
  DeviceGroup,
  DeviceProfile,
  FarmRunSpec,
  GeneratedProject,
  NativeFarmRunRequest,
  NativeHealth,
  NativeRecordingStartRequest,
  MultiDeviceRunSummary,
  RunLogCallback,
  RunSummary,
  SerializedAutomationError,
  IpcResponse,
} from '@automate-plus/contracts';
import { createRequest, createRuntimeId, encodeNativeIpcMessage } from '@automate-plus/contracts';
import type { SessionIR } from '@automate-plus/ir-schema';
import { ApiFunctionalRunner } from '@automate-plus/runner-core/browser';
import type { LoopingSummary, K6StressMetrics } from '@automate-plus/stress-engine/browser';
import {
  BROWSER_RUNTIME_BLOCKED_REASON,
  RuntimeManagerClient,
  type RuntimeManagerHostState,
  type RuntimeManagerInvoke,
  type RuntimeMethod,
  type RuntimeMethodPayloads,
  type RuntimeMethodResponses,
} from './runtimeManager.js';

type NativeCommand = (command: string, body?: unknown) => Promise<unknown>;

export interface NativeHostStatus {
  available: boolean;
  state: NativeHealth['state'];
  deviceDiscovery: boolean;
  androidRecording: boolean;
  farmReplay: boolean;
  nativeExecution: boolean;
  reason: string;
  missingPrerequisites: readonly string[];
}

export type NativeDialogPickMode = 'folder' | 'file';

export interface NativeDialogFilter {
  name: string;
  extensions: readonly string[];
}

export interface NativeDialogPickRequest {
  mode: NativeDialogPickMode;
  title: string;
  initialPath?: string;
  filters?: readonly NativeDialogFilter[];
}

export type NativeDialogPickResponse =
  | { protocolVersion: '1.0'; selectedPath: string; cancelled: false }
  | { protocolVersion: '1.0'; selectedPath: null; cancelled: true };

export type RuntimePreflightStatus = 'ready' | 'blocked' | 'error' | 'cancelled';

export interface RuntimePreflightSummary {
  status: RuntimePreflightStatus;
  checkedAt: number;
  reason: string;
  missingPrerequisites: readonly string[];
  catalogEntryCount?: number;
  rootCount?: number;
  writableRootCount?: number;
  installedPackCount?: number;
  healthyPackCount?: number;
  healthIssueCount?: number;
  catalogNeedsReviewCount?: number;
}

export class NativeIpcError extends Error {
  public readonly code: SerializedAutomationError['code'] | string;
  public readonly details: Record<string, unknown>;

  constructor(
    code: SerializedAutomationError['code'] | string,
    message: string,
    details: Record<string, unknown> = {},
    name = 'NativeIpcError',
  ) {
    super(message);
    this.name = name;
    this.code = code;
    this.details = details;
  }
}

interface NativeBridgeObject {
  invoke?: NativeCommand;
}

const BROWSER_BLOCKED_REASON = 'Native Android host is unavailable. Connect the offline desktop host to use Android features.';
const BROWSER_DIALOG_BLOCKED_REASON = 'Native folder selection is blocked in browser mode. Run the offline desktop host to choose a local folder.';
const NATIVE_PREFLIGHT_PENDING_REASON = 'Native host preflight has not completed. Check the native host before using runtime actions.';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function asNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function unavailableNativeStatus(reason: string, missingPrerequisites: readonly string[] = []): NativeHostStatus {
  return {
    available: false,
    state: 'blocked',
    deviceDiscovery: false,
    androidRecording: false,
    farmReplay: false,
    nativeExecution: false,
    reason,
    missingPrerequisites: [...missingPrerequisites],
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isBlockedNativeError(error: unknown): boolean {
  if (!(error instanceof NativeIpcError)) return false;
  return ['CAPABILITY_ERROR', 'RUNTIME_MISSING', 'PATH_DENIED', 'PROJECT_PREREQUISITE_MISSING'].includes(error.code);
}

function parseNativeDialogPickResponse(value: unknown): NativeDialogPickResponse {
  if (!isRecord(value) || value.protocolVersion !== '1.0') {
    throw new NativeIpcError('PROTOCOL_ERROR', 'Native dialog returned an invalid versioned response.');
  }
  if (value.cancelled === true && value.selectedPath === null) {
    return { protocolVersion: '1.0', selectedPath: null, cancelled: true };
  }
  if (value.cancelled === false && asNonEmptyString(value.selectedPath)) {
    return { protocolVersion: '1.0', selectedPath: value.selectedPath.trim(), cancelled: false };
  }
  throw new NativeIpcError('PROTOCOL_ERROR', 'Native dialog returned neither a selected path nor a cancellation state.');
}

function isDeviceProfile(value: unknown): value is DeviceProfile {
  if (!isRecord(value)) return false;
  const resolution = value.resolution;
  return value.schemaVersion === 1
    && asNonEmptyString(value.deviceId)
    && asNonEmptyString(value.adbSerial)
    && typeof value.model === 'string'
    && typeof value.manufacturer === 'string'
    && typeof value.product === 'string'
    && typeof value.androidVersion === 'string'
    && typeof value.sdkVersion === 'number'
    && typeof value.isEmulator === 'boolean'
    && isRecord(resolution)
    && typeof resolution.width === 'number'
    && typeof resolution.height === 'number'
    && typeof value.density === 'number'
    && ['portrait', 'landscape', 'unknown'].includes(String(value.orientation))
    && ['usb', 'tcpip', 'emulator', 'unknown'].includes(String(value.transport))
    && ['device', 'offline', 'unauthorized'].includes(String(value.status))
    && typeof value.healthState === 'string'
    && typeof value.lastSeenAt === 'number';
}

function isDeviceGroup(value: unknown): value is DeviceGroup {
  return isRecord(value)
    && asNonEmptyString(value.id)
    && asNonEmptyString(value.name)
    && Array.isArray(value.deviceIds)
    && value.deviceIds.every((deviceId) => asNonEmptyString(deviceId))
    && typeof value.createdAt === 'number'
    && typeof value.updatedAt === 'number';
}

function responseArray(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (isRecord(value) && Array.isArray(value.items)) return value.items;
  return [];
}

function createBlockedRunSummary(sessionId: string, error: string, totalSteps = 0): RunSummary {
  return {
    runId: createRuntimeId(),
    sessionId,
    status: 'blocked',
    passedSteps: 0,
    failedSteps: 0,
    totalSteps,
    durationMs: 0,
    error,
  };
}

function createBlockedFarmSummary(sessionId: string, spec: FarmRunSpec, error: string): MultiDeviceRunSummary {
  const now = Date.now();
  const selectedDeviceCount = spec.deviceIds?.length ?? 0;
  const totalPlannedIterations = spec.strategy === 'split-iterations'
    ? spec.totalIterations ?? 0
    : (spec.iterationsPerDevice ?? 0) * (spec.strategy === 'single' ? Math.min(selectedDeviceCount, 1) : selectedDeviceCount);
  return {
    farmRunId: createRuntimeId(),
    sessionId,
    strategy: spec.strategy,
    failurePolicy: spec.failurePolicy,
    status: 'blocked',
    totalPlannedIterations,
    totalCompletedIterations: 0,
    totalPassedIterations: 0,
    totalFailedIterations: 0,
    durationMs: 0,
    deviceRuns: [],
    startedAt: now,
    finishedAt: now,
    errorSummary: error,
  };
}

class NativeCapabilityAdapter {
  private status: NativeHostStatus = unavailableNativeStatus(BROWSER_BLOCKED_REASON);
  private preflightChecked = false;
  private farmRun: { id?: string; cancelRequested: boolean } | undefined;

  public getStatus(): NativeHostStatus {
    return this.status;
  }

  public hasBridge(): boolean {
    return Boolean(this.resolveBridge()?.invoke);
  }

  public runtimeHostState(): RuntimeManagerHostState {
    if (!this.hasBridge()) {
      return { mode: 'browser', status: 'blocked', reason: BROWSER_RUNTIME_BLOCKED_REASON };
    }
    return { mode: 'native', status: 'ready', reason: this.preflightChecked
      ? this.status.reason
      : NATIVE_PREFLIGHT_PENDING_REASON };
  }

  public runtimeInvoke: RuntimeManagerInvoke = async <M extends RuntimeMethod>(
    method: M,
    payload: RuntimeMethodPayloads[M],
  ): Promise<RuntimeMethodResponses[M]> => this.request<RuntimeMethodResponses[M]>(method, payload);

  public async probe(): Promise<NativeHostStatus> {
    const bridge = this.resolveBridge();
    this.preflightChecked = true;
    if (!bridge) {
      this.status = unavailableNativeStatus(BROWSER_BLOCKED_REASON);
      return this.status;
    }

    try {
      const health = await this.request<NativeHealth>('native.health', {});
      const capabilities = health.capabilities;
      const available = health.state === 'ready'
        && health.host === 'tauri-rust'
        && health.available !== false;
      const healthReason = health.reason
        || (available ? 'Native Tauri desktop host is ready.' : 'Native host runtime prerequisites are blocked.');
      this.status = {
        available,
        state: health.state,
        deviceDiscovery: available && capabilities.deviceDiscovery === true,
        androidRecording: available && capabilities.androidRecording === true,
        farmReplay: available && capabilities.farmReplay === true,
        nativeExecution: available && capabilities.nativeExecution === true,
        reason: healthReason,
        missingPrerequisites: health.missingPrerequisites.filter(asNonEmptyString),
      };
    } catch (error) {
      this.status = unavailableNativeStatus(`Native host health check failed: ${errorMessage(error)}`);
    }
    return this.status;
  }

  public async pickDialog(pickRequest: NativeDialogPickRequest): Promise<NativeDialogPickResponse> {
    if (!this.hasBridge()) {
      throw new NativeIpcError('CAPABILITY_ERROR', BROWSER_DIALOG_BLOCKED_REASON, { mode: 'browser' });
    }
    const response = await this.request<unknown>('native.dialog.pick', pickRequest);
    return parseNativeDialogPickResponse(response);
  }

  public async openReleaseLink(url: string): Promise<void> {
    const response = await this.request<unknown>('native.release.open', { url });
    if (!isRecord(response) || response.opened !== true) throw new Error('Windows did not open the release link.');
  }

  public async listDeviceProfiles(): Promise<DeviceProfile[]> {
    if (!this.status.deviceDiscovery) return [];
    const response = await this.request<unknown>('devices.discover', {});
    const devices = isRecord(response) && Array.isArray(response.devices) ? response.devices : responseArray(response);
    return devices.filter(isDeviceProfile);
  }

  public async listDeviceGroups(): Promise<DeviceGroup[]> {
    const response = await this.request<unknown>('device-groups.list', {});
    const groups = isRecord(response) && Array.isArray(response.groups)
      ? response.groups
      : responseArray(response);
    return groups.filter(isDeviceGroup);
  }

  public async saveDeviceGroup(group: DeviceGroup): Promise<DeviceGroup> {
    const response = await this.request<unknown>('device-groups.create', { group });
    if (!isDeviceGroup(response)) throw new Error('Native host returned an invalid device group.');
    return response;
  }

  public async deleteDeviceGroup(groupId: string): Promise<boolean> {
    const response = await this.request<unknown>('device-groups.delete', { groupId });
    return isRecord(response) && response.deleted === true;
  }

  public async startAndroidRecording(session: SessionIR, deviceIds: readonly string[], primaryDeviceId: string): Promise<void> {
    this.require(this.status.androidRecording, 'androidRecording');
    const plan: NativeRecordingStartRequest['plan'] = {
      schemaVersion: 1,
      recordingId: createRuntimeId(),
      sessionId: session.id,
      mode: 'primary-followers',
      primaryDeviceId,
      followerDeviceIds: deviceIds.filter((deviceId) => deviceId !== primaryDeviceId),
    };
    await this.request('recording.start', { session, plan });
  }

  public async stopRecording(): Promise<void> {
    if (!this.status.androidRecording) return;
    await this.request('recording.stop', { recordingId: '' });
  }

  public async runNativeTest(session: SessionIR, framework: string, language: string): Promise<RunSummary> {
    this.require(this.status.nativeExecution, 'nativeExecution');
    const response = await this.request<unknown>('native.run', { session, framework, language });
    if (!isRecord(response) || typeof response.runId !== 'string' || typeof response.status !== 'string') {
      throw new Error('Native host returned an invalid run summary.');
    }
    return response as unknown as RunSummary;
  }

  public async runFarmTest(session: SessionIR, spec: FarmRunSpec): Promise<MultiDeviceRunSummary> {
    this.require(this.status.farmReplay, 'farmReplay');
    if (this.farmRun) throw new Error('A native farm run is already in progress.');
    const run: NonNullable<NativeCapabilityAdapter['farmRun']> = { cancelRequested: false };
    this.farmRun = run;
    try {
      const response = await this.request<unknown>('farm.run.start', { session, spec } satisfies NativeFarmRunRequest);
      if (!isRecord(response) || typeof response.farmRunId !== 'string' || typeof response.status !== 'string') {
        throw new Error('Native host returned an invalid farm summary.');
      }
      run.id = response.farmRunId;
      let summary = response as unknown as MultiDeviceRunSummary;
      if (run.cancelRequested && summary.status === 'running') await this.request('farm.run.cancel', { runId: run.id });
      while (summary.status === 'running') {
        await new Promise<void>((resolve) => window.setTimeout(resolve, 250));
        const next = await this.request<unknown>('farm.run.status', { runId: summary.farmRunId });
        if (!isRecord(next) || typeof next.farmRunId !== 'string' || typeof next.status !== 'string') {
          throw new Error('Native host returned an invalid farm status summary.');
        }
        summary = next as unknown as MultiDeviceRunSummary;
      }
      return summary;
    } finally {
      this.farmRun = undefined;
    }
  }

  public async listArtifacts(runId?: string): Promise<readonly unknown[]> {
    const response = await this.request<unknown>('artifacts.list', runId ? { runId } : {});
    if (!isRecord(response) || !Array.isArray(response.artifacts)) {
      throw new Error('Native host returned an invalid artifact index response.');
    }
    return response.artifacts;
  }

  public async cancel(): Promise<void> {
    if (!this.status.available && !this.status.farmReplay) return;
    if (!this.farmRun) return;
    this.farmRun.cancelRequested = true;
    if (this.farmRun.id) await this.request('farm.run.cancel', { runId: this.farmRun.id });
  }

  private resolveBridge(): NativeBridgeObject | undefined {
    const globals = globalThis as typeof globalThis & {
      __AUTOMATE_PLUS_NATIVE_BRIDGE__?: NativeBridgeObject;
      __TAURI__?: { core?: NativeBridgeObject };
      __TAURI_INTERNALS__?: NativeBridgeObject;
    };
    return globals.__AUTOMATE_PLUS_NATIVE_BRIDGE__
      ?? globals.__TAURI__?.core
      ?? globals.__TAURI_INTERNALS__;
  }

  public async request<T>(method: string, payload: unknown): Promise<T> {
    const bridge = this.resolveBridge();
    if (!bridge?.invoke) {
      throw new NativeIpcError('CAPABILITY_ERROR', BROWSER_RUNTIME_BLOCKED_REASON, { method, mode: 'browser' });
    }
    const request = createRequest(method, payload ?? {});
    const raw = await bridge.invoke('automate_plus_dispatch', encodeNativeIpcMessage(request));
    if (!isRecord(raw) || raw.protocolVersion !== '1.0' || raw.kind !== 'response' || !isRecord(raw.payload)) {
      throw new Error('Native host returned an invalid versioned IPC response.');
    }
    const response = raw as unknown as IpcResponse<T>;
    if (!response.payload.ok) {
      const failure = response.payload.error;
      throw new NativeIpcError(failure.code, failure.message, failure.details, failure.name);
    }
    return response.payload.data;
  }

  private require(available: boolean, capability: string): void {
    if (!available) throw new Error(`Native capability '${capability}' is unavailable. ${this.status.reason}`);
  }
}

class BrowserStorageEngine {
  private readonly prefix = 'automateplus.desktop.v2';

  private getStorage(): Storage {
    if (typeof globalThis.localStorage === 'undefined') {
      throw new Error('Browser local storage is unavailable; the migration shell is blocked.');
    }
    return globalThis.localStorage;
  }

  public async read<T>(collection: string): Promise<T[]> {
    const value = this.getStorage().getItem(`${this.prefix}.${collection}`);
    if (!value) return [];
    try {
      const parsed: unknown = JSON.parse(value);
      if (!Array.isArray(parsed)) throw new Error('stored value is not a collection');
      return parsed as T[];
    } catch (error) {
      throw new Error(`Browser storage collection '${collection}' is invalid.`, { cause: error });
    }
  }

  public async write<T>(collection: string, data: T[]): Promise<void> {
    this.getStorage().setItem(`${this.prefix}.${collection}`, JSON.stringify(data));
  }
}

export class DesktopBridgeService {
  public projectRepo: ProjectRepository;
  public sessionRepo: SessionRepository;
  public runRepo: RunRepository;
  public deviceRepo: DeviceRepository;
  public deviceGroupRepo: DeviceGroupRepository;
  public farmRunRepo: FarmRunRepository;
  public webRecorder: WebRecorder;
  public apiRunner: ApiFunctionalRunner;

  private readonly native = new NativeCapabilityAdapter();

  constructor() {
    const storage = new BrowserStorageEngine();
    this.projectRepo = new ProjectRepository(storage);
    this.sessionRepo = new SessionRepository(storage);
    this.runRepo = new RunRepository(storage);
    this.deviceRepo = new DeviceRepository(storage);
    this.deviceGroupRepo = new DeviceGroupRepository(storage);
    this.farmRunRepo = new FarmRunRepository(storage);
    this.webRecorder = new WebRecorder(new PlaywrightCdpBrowserTransport());
    this.apiRunner = new ApiFunctionalRunner();
  }

  public getCapabilities(): CapabilityManifest[] {
    return GeneratorFactory.getSupportedCombinations().map((combination) =>
      GeneratorFactory.getGenerator(combination.framework, combination.language).manifest,
    );
  }

  public getNativeHostStatus(): NativeHostStatus {
    return this.native.getStatus();
  }

  public hasNativeBridge(): boolean {
    return this.native.hasBridge();
  }

  public agentRequest<T>(method: 'agent.open' | 'agent.poll' | 'agent.finish' | 'agent.close' | 'agent.connected', payload: unknown): Promise<T> {
    return this.native.request<T>(method, payload);
  }

  public pickDialog(request: NativeDialogPickRequest): Promise<NativeDialogPickResponse> {
    return this.native.pickDialog(request);
  }

  public pickDirectory(): Promise<NativeDialogPickResponse> {
    return this.pickDialog({ mode: 'folder', title: 'Choose AutomatePlus workspace folder' });
  }

  public openReleaseLink(url: string): Promise<void> {
    return this.native.openReleaseLink(url);
  }

  public getRuntimeHostState(): RuntimeManagerHostState {
    return this.native.runtimeHostState();
  }

  public getRuntimeManager(): RuntimeManagerClient {
    return new RuntimeManagerClient(this.native.runtimeInvoke, this.getRuntimeHostState());
  }

  public probeNativeHost(): Promise<NativeHostStatus> {
    return this.native.probe();
  }

  public async checkRuntimePreflight(): Promise<RuntimePreflightSummary> {
    const checkedAt = Date.now();
    const nativeHostStatus = await this.native.probe();
    const host = this.native.runtimeHostState();
    const base = {
      checkedAt,
      missingPrerequisites: nativeHostStatus.missingPrerequisites,
    };

    if (host.mode !== 'native' || !this.hasNativeBridge()) {
      return {
        ...base,
        status: 'blocked',
        reason: host.reason || nativeHostStatus.reason,
      };
    }

    try {
      const manager = this.getRuntimeManager();
      const catalog = await manager.catalogList();
      const roots = await manager.scanRoots();
      const verification = await manager.verifyAll();
      const health = await manager.health();
      if (!Array.isArray(catalog.entries) || !Array.isArray(roots.roots) || !Array.isArray(verification.packs) || !Array.isArray(health.packs)) {
        throw new NativeIpcError('PROTOCOL_ERROR', 'Runtime preflight returned an invalid catalog, verification, roots, or health response.');
      }

      const installedPacks = roots.roots.flatMap((root) => {
        if (!Array.isArray(root.installedPacks)) {
          throw new NativeIpcError('PROTOCOL_ERROR', 'Runtime preflight returned an invalid installed-pack list.');
        }
        return root.installedPacks;
      });
      const catalogNeedsReviewCount = catalog.entries.filter((entry) => entry.status === 'NeedsReview').length;
      const healthyPackCount = health.packs.filter((pack) => pack.status === 'ready').length;
      const healthIssueCount = health.packs.filter((pack) => pack.status !== 'ready').length;
      const status: RuntimePreflightStatus = catalogNeedsReviewCount > 0 || healthIssueCount > 0 || healthyPackCount === 0
        ? 'blocked'
        : 'ready';
      const reason = catalogNeedsReviewCount > 0
        ? `Runtime catalog requires review for ${catalogNeedsReviewCount} pack(s).`
        : healthIssueCount > 0
          ? `${healthIssueCount} runtime pack health check(s) are not ready.`
          : healthyPackCount === 0
            ? 'No verified runtime pack passed health checks. Review Runtime Manager for available prerequisites.'
            : 'Native runtime catalog, local roots, and health checks completed.';
      return {
        ...base,
        status,
        reason,
        catalogEntryCount: catalog.entries.length,
        catalogNeedsReviewCount,
        rootCount: roots.roots.length,
        writableRootCount: roots.roots.filter((root) => root.writable).length,
        installedPackCount: installedPacks.length,
        healthyPackCount,
        healthIssueCount,
      };
    } catch (error) {
      return {
        ...base,
        status: error instanceof NativeIpcError && error.code === 'CANCELLED'
          ? 'cancelled'
          : isBlockedNativeError(error) ? 'blocked' : 'error',
        reason: errorMessage(error),
      };
    }
  }

  public async listAndroidDevices(): Promise<AndroidDeviceInfo[]> {
    return (await this.listDeviceProfiles()).map((profile) => ({
      id: profile.deviceId,
      model: profile.model,
      product: profile.product,
      androidVersion: profile.androidVersion,
      sdkVersion: profile.sdkVersion,
      isEmulator: profile.isEmulator,
      status: profile.status,
    }));
  }

  public async listDeviceProfiles(): Promise<DeviceProfile[]> {
    if (!this.native.getStatus().available) await this.native.probe();
    if (!this.native.getStatus().deviceDiscovery) return [];
    try {
      return await this.native.listDeviceProfiles();
    } catch {
      return [];
    }
  }

  public async listDeviceGroups(): Promise<DeviceGroup[]> {
    if (this.native.hasBridge()) {
      return this.native.listDeviceGroups();
    }
    return this.deviceGroupRepo.getAll();
  }

  public async saveDeviceGroup(group: DeviceGroup): Promise<DeviceGroup> {
    if (this.native.hasBridge()) {
      return this.native.saveDeviceGroup(group);
    }
    return this.deviceGroupRepo.save(group);
  }

  public async deleteDeviceGroup(groupId: string): Promise<boolean> {
    if (this.native.hasBridge()) {
      return this.native.deleteDeviceGroup(groupId);
    }
    return this.deviceGroupRepo.delete(groupId);
  }

  public generateCode(session: SessionIR, framework: string, language: string): Promise<GeneratedProject> {
    const generator = GeneratorFactory.getGenerator(framework, language);
    return generator.generateFullProject(session);
  }

  public async runInteractiveTest(session: SessionIR, onLog: RunLogCallback, allowedApiOrigin?: string): Promise<RunSummary> {
    if (session.platform === 'api') {
      const summary = await this.apiRunner.run(session, { executionMode: 'functional', allowedApiOrigin }, onLog);
      await this.saveRunSummary(session.id, summary);
      return summary;
    }
    const reason = session.platform === 'android'
      ? 'Run Android sessions from Device Farm with a verified Appium runtime and an authorized device.'
      : 'In-app Web replay requires a verified browser executor. Generate the project to run it in its supported framework.';
    const summary = createBlockedRunSummary(session.id, reason, session.steps.length);
    onLog({ timestamp: Date.now(), type: 'error', message: summary.error ?? 'Interactive execution is blocked.' });
    return summary;
  }

  private async saveRunSummary(sessionId: string, summary: RunSummary): Promise<void> {
    try {
      await this.runRepo.saveRun({
        id: summary.runId,
        sessionId,
        framework: 'interactive',
        language: 'ts',
        executionMode: 'interactive',
        status: summary.status,
        iterationsTarget: 1,
        iterationsCompleted: summary.status === 'passed' || summary.status === 'failed' ? 1 : 0,
        durationMs: summary.durationMs,
        startedAt: Date.now() - summary.durationMs,
        finishedAt: Date.now(),
        errorSummary: summary.error,
      });
    } catch {
      // Storage failure does not disrupt execution summary
    }
  }

  public async runNativeTest(session: SessionIR, framework: string, language: string, onLog: RunLogCallback): Promise<RunSummary> {
    try {
      const summary = await this.native.runNativeTest(session, framework, language);
      if (summary.error) onLog({ timestamp: Date.now(), type: 'error', message: summary.error });
      return summary;
    } catch (error) {
      const summary = createBlockedRunSummary(session.id, error instanceof Error ? error.message : String(error), session.steps.length);
      onLog({ timestamp: Date.now(), type: 'error', message: summary.error ?? 'Native execution is blocked.' });
      return summary;
    }
  }

  public startAndroidRecording(session: SessionIR, deviceIds: readonly string[], primaryDeviceId: string): Promise<void> {
    return this.native.startAndroidRecording(session, deviceIds, primaryDeviceId);
  }

  public stopRecording(): Promise<void> {
    return this.native.stopRecording();
  }

  public async runFarmTest(
    session: SessionIR,
    spec: FarmRunSpec,
    onLog: RunLogCallback,
    onProgress?: (summary: MultiDeviceRunSummary) => void,
  ): Promise<MultiDeviceRunSummary> {
    try {
      const summary = await this.native.runFarmTest(session, spec);
      onProgress?.(summary);
      return summary;
    } catch (error) {
      const summary = createBlockedFarmSummary(session.id, spec, error instanceof Error ? error.message : String(error));
      onLog({ timestamp: Date.now(), type: 'error', message: summary.errorSummary ?? 'Farm execution is blocked.' });
      onProgress?.(summary);
      return summary;
    }
  }

  public listArtifacts(runId?: string): Promise<readonly unknown[]> {
    if (!this.native.hasBridge()) return Promise.resolve([]);
    return this.native.listArtifacts(runId);
  }

  public async runLooping(
    session: SessionIR,
    iterations: number,
    onLog: RunLogCallback,
    onProgress?: (current: number, total: number, summary: RunSummary) => void,
  ): Promise<LoopingSummary> {
    if (!Number.isInteger(iterations) || iterations < 1 || iterations > MAX_FUNCTIONAL_ITERATIONS) {
      throw new Error(`Loop iterations must be an integer from 1 to ${MAX_FUNCTIONAL_ITERATIONS}.`);
    }
    const runId = createRuntimeId();

    if (session.platform !== 'api') {
      const summary = await this.runInteractiveTest(session, onLog);
      onProgress?.(0, iterations, summary);
      return { runId, totalIterations: iterations, completedIterations: 0, successfulIterations: 0, failedIterations: 0, averageIterationMs: 0, status: 'blocked' };
    }

    let successfulIterations = 0;
    let failedIterations = 0;
    let totalDuration = 0;
    let status: LoopingSummary['status'] = 'passed';
    for (let current = 1; current <= iterations; current += 1) {
      const summary = await this.apiRunner.run(session, { executionMode: 'loop' }, onLog);
      totalDuration += summary.durationMs;
      if (summary.status === 'passed') successfulIterations += 1;
      else if (summary.status === 'failed') failedIterations += 1;
      onProgress?.(successfulIterations + failedIterations, iterations, summary);
      if (summary.status !== 'passed') {
        status = summary.status === 'cancelled' || summary.status === 'stopped' ? 'cancelled'
          : summary.status === 'blocked' ? 'blocked' : 'failed';
        break;
      }
    }
    const completedIterations = successfulIterations + failedIterations;
    return {
      runId,
      totalIterations: iterations,
      completedIterations,
      successfulIterations,
      failedIterations,
      averageIterationMs: completedIterations ? totalDuration / completedIterations : 0,
      status,
    };
  }

  public async runK6Stress(
    _session: SessionIR,
    _targetRps: number,
    _durationSeconds: number,
    _maxVus: number | undefined,
    onLog: RunLogCallback,
  ): Promise<K6StressMetrics> {
    const message = 'In-app k6 execution requires a verified native k6 executor. Generate a k6 project to run it with your local k6 runtime.';
    onLog({ timestamp: Date.now(), type: 'error', message });
    throw new Error(message);
  }

  public cancelExecution(): Promise<void> {
    return Promise.all([this.apiRunner.stop(), this.native.cancel()]).then(() => undefined);
  }
}

export const bridge = new DesktopBridgeService();
export const MAX_FUNCTIONAL_ITERATIONS = 100;
