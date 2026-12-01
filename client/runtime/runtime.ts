import { floatingThemeFor, type AgentTarget, type AlertCard, type AlertTarget, type AlertThemeColors, type FloatingTheme } from "../../shared/alerts";
import {
  attentionTarget, describeAlert, describeTerminalAlert, sampleCard, signalKind, signalWorkspaceId, type AlertSignal,
} from "./attention";
import { chimeBase64 } from "./chimes";
import type {
  ElectAlertInput, FloatingClick, FloatingFailure, FloatingOutcome, LoadSoundResult, ReportClientInput, ShowFloatingInput, SoundError,
} from "../../shared/contracts";
import { createHostObserver, type AgentInfo, type HostObserver, type HostSummary, type ResolveApi } from "./observer";
import { isSilentPlan, planAlert, type AlertPlan, type AlertSource } from "./routing";
import { AlertSettingsSchema, type AlertKind, type AlertSettings, type FloatingCorner } from "../../shared/settings";

export interface ToastCardRequest {
  card: AlertCard;
  theme: FloatingTheme;
  corner: FloatingCorner;
  durationMs: number;
  maxCards: number;
  onPress(): void;
}

export type FloatingRequest = Omit<ShowFloatingInput, "clientId">;

export interface FloatingSurface {
  showFloating(request: FloatingRequest): Promise<FloatingFailure | null>;
}

export interface StreamHandle {
  ready: Promise<void>;
  release(): void;
}

export interface PresencePort {
  openPresence(onAttached: (key: string | null) => void, onClosed: () => void): StreamHandle;
  reportClient(input: ReportClientInput): Promise<void>;
  electAlert(input: ElectAlertInput): Promise<boolean>;
  isWindowFocused(): boolean;
  onWindowUse(listener: () => void): () => void;
  rankChanged(): void;
}
export interface FloatingPort {
  claimWindow(): Promise<FloatingOutcome>;
  showFloating(input: ShowFloatingInput): Promise<FloatingOutcome>;
  openClickStream(onClick: (click: FloatingClick) => void, onClosed: () => void): StreamHandle;
  openTarget(target: AlertTarget): void;
}
export interface SoundPort {
  loadSound(path: string): Promise<LoadSoundResult>;
  playAudio(input: { base64: string; mimeType: string }): Promise<void>;
}
export interface SurfacePort {
  theme(): AlertThemeColors | null;
  showToast(request: ToastCardRequest): boolean;
  isAgentFocused(target: AgentTarget): boolean;
  desktopPlatform(): string | null;
}
export type AlertsRuntimeDeps = PresencePort & FloatingPort & SoundPort & SurfacePort & {
  clientId: string;
  resolveApi: ResolveApi;
  readSettings(): Promise<AlertSettings | null>;
  isLeader(): boolean;
  /** The window's other copies, best first; each shows cards through its own daemon. */
  floatingPeers(): readonly FloatingSurface[];
};

export interface SoundOutcome {
  played: "custom" | "builtin" | "none";
  fileError: SoundError | null;
  playerError: string | null;
}
export type TestOutcome =
  | { ok: true }
  | { ok: false; reason: FloatingFailure | "no-theme" | "no-toast-surface" };

export interface AlertsRuntime {
  setHosts(hosts: readonly HostSummary[]): void;
  /** The daemon key while presence is attached; the window's copies elect the lowest as leader. */
  rank(): string | null;
  syncRole(): void;
  showFloatingHere(request: FloatingRequest): Promise<FloatingFailure | null>;
  testSound(kind: AlertKind, soundPath: string): Promise<SoundOutcome>;
  testToast(): Promise<TestOutcome>;
  testFloating(): Promise<TestOutcome>;
  dispose(): void;
}

interface ClickSession {
  stream?: StreamHandle;
  claimed: boolean;
}

const SAMPLE_SETTINGS = AlertSettingsSchema.parse({});
export const USE_REPORT_INTERVAL_MS = 5000;

// A daemon on another machine answers no-window, so any other failure says more about why no card showed.
function mostUseful(failures: readonly FloatingFailure[]): FloatingFailure {
  return failures.find((failure) => failure !== "no-window") ?? "no-window";
}

function presentation(card: AlertCard, theme: AlertThemeColors, settings: AlertSettings): FloatingRequest {
  return {
    card, theme: floatingThemeFor(card.kind, theme), corner: settings.floatingCorner,
    durationMs: settings.autoDismissSeconds * 1000, maxCards: settings.maxStackedCards,
  };
}

class Runtime {
  private disposed = false;
  private sequence = 0;
  private session: ClickSession | null = null;
  private preparation: Promise<FloatingFailure | null> | undefined;
  private readonly observer: HostObserver;
  private readonly timer: ReturnType<typeof setInterval>;
  private presence: StreamHandle | null = null;
  private key: string | null = null;
  private hosts: readonly HostSummary[] = [];
  private onlineHostIds = "";
  private hostStatus = new Map<string, string>();
  private readonly removeUseListener: () => void;
  private useTimer: ReturnType<typeof setTimeout> | null = null;
  private usedSinceReport = false;
  private readonly ownSurface: FloatingSurface = { showFloating: (request) => this.showFloatingHere(request) };
  private lastSurface: FloatingSurface | null = null;

  constructor(private readonly deps: AlertsRuntimeDeps) {
    this.observer = createHostObserver({ resolveApi: deps.resolveApi, onAttention: (host, signal) => this.deliver(host, signal) });
    this.timer = setInterval(() => {
      this.observer.sync();
      this.openPresence();
    }, 5000);
    this.removeUseListener = deps.onWindowUse(() => this.onUse());
    this.openPresence();
    void this.prewarm();
  }

  private dropPresence(opening: StreamHandle): void {
    if (this.presence !== opening) return;
    this.presence = null;
    opening.release();
    this.setKey(null);
  }

  private setKey(key: string | null): void {
    if (key === this.key) return;
    this.key = key;
    this.deps.rankChanged();
  }

  private attached(opening: StreamHandle | undefined, key: string | null): void {
    if (this.disposed || !opening || this.presence !== opening) return;
    this.setKey(key);
    this.report();
  }

  private openPresence(): void {
    if (this.disposed || this.presence) return;
    let opening: StreamHandle | undefined;
    try {
      opening = this.deps.openPresence(
        (key) => this.attached(opening, key),
        () => opening && this.dropPresence(opening),
      );
    } catch {
      return;
    }
    const stream = opening;
    this.presence = stream;
    stream.ready.catch(() => this.dropPresence(stream));
  }

  private onlineIds(): string[] {
    return [...this.hostStatus].filter(([, status]) => status === "online").map(([id]) => id);
  }

  private onUse(): void {
    if (this.disposed) return;
    if (this.useTimer) {
      this.usedSinceReport = true;
      return;
    }
    this.report(true);
    this.useTimer = setTimeout(() => {
      this.useTimer = null;
      if (!this.usedSinceReport) return;
      this.usedSinceReport = false;
      this.onUse();
    }, USE_REPORT_INTERVAL_MS);
  }

  private report(used = false): void {
    if (this.disposed) return;
    void this.deps
      .reportClient({ clientId: this.deps.clientId, used, hostIds: this.onlineIds() })
      .catch(() => {});
  }

  private async elected(host: HostSummary): Promise<boolean> {
    try {
      return await this.deps.electAlert({ clientId: this.deps.clientId, hostId: host.serverId });
    } catch {
      return true;
    }
  }

  private releaseStream(): void {
    const stream = this.session?.stream;
    this.session = null;
    stream?.release();
  }

  private async openClickSession(): Promise<ClickSession | null> {
    const opening: ClickSession = { claimed: false };
    this.session = opening;
    try {
      opening.stream = this.deps.openClickStream(
        ({ target }) => {
          if (this.session === opening && target) this.deps.openTarget(target);
        },
        () => {
          if (this.session === opening) this.session = null;
        },
      );
      await opening.stream.ready;
    } catch {
      if (this.session === opening) this.releaseStream();
    }
    return this.session === opening ? opening : null;
  }

  private async prepare(): Promise<FloatingFailure | null> {
    if (this.disposed) return "helper-failed";
    const current = this.session ?? await this.openClickSession();
    if (this.disposed) return "helper-failed";
    if (!current || this.session !== current) return "no-click-stream";
    return current.claimed ? null : this.claim(current);
  }

  private async claim(current: ClickSession): Promise<FloatingFailure | null> {
    try {
      const result = await this.deps.claimWindow();
      if (this.disposed) return "helper-failed";
      if (this.session !== current) return "no-click-stream";
      current.claimed = result.ok;
      return result.ok ? null : result.reason;
    } catch {
      return "helper-failed";
    }
  }

  private prepareFloating(): Promise<FloatingFailure | null> {
    this.preparation ??= this.prepare().finally(() => { this.preparation = undefined; });
    return this.preparation;
  }

  private async prewarm(): Promise<void> {
    try {
      if (this.deps.desktopPlatform() !== "win32") return;
      const settings = await this.deps.readSettings();
      if (!this.disposed && settings?.floatingEnabled) await this.prepareFloating();
    } catch {}
  }

  private resetAfterFailure(reason: FloatingFailure, attempted: ClickSession): void {
    if (this.session !== attempted) return;
    if (reason === "no-window") attempted.claimed = false;
    if (reason === "no-click-stream") this.releaseStream();
  }

  async showFloatingHere(request: FloatingRequest): Promise<FloatingFailure | null> {
    const failure = await this.prepareFloating();
    if (this.disposed) return "helper-failed";
    if (failure) return failure;
    const attempted = this.session;
    if (!attempted?.claimed) return "no-click-stream";
    try {
      const result = await this.deps.showFloating({ ...request, clientId: this.deps.clientId });
      if (this.disposed) return "helper-failed";
      if (result.ok) return null;
      this.resetAfterFailure(result.reason, attempted);
      return result.reason;
    } catch {
      return "helper-failed";
    }
  }

  private surfaces(): FloatingSurface[] {
    const all = [this.ownSurface, ...this.deps.floatingPeers()];
    const last = this.lastSurface;
    return last && all.includes(last) ? [last, ...all.filter((surface) => surface !== last)] : all;
  }

  private async showFloating(request: FloatingRequest): Promise<FloatingFailure | null> {
    const failures: FloatingFailure[] = [];
    for (const surface of this.surfaces()) {
      const failure = await surface.showFloating(request).catch((): FloatingFailure => "helper-failed");
      if (this.disposed) return "helper-failed";
      if (failure === null) {
        this.lastSurface = surface;
        return null;
      }
      failures.push(failure);
    }
    return mostUseful(failures);
  }

  private showToast(request: Omit<ToastCardRequest, "onPress">): boolean {
    if (this.disposed) return false;
    try {
      return this.deps.showToast({
        ...request,
        onPress: () => {
          if (!this.disposed && request.card.target) this.deps.openTarget(request.card.target);
        },
      });
    } catch {
      return false;
    }
  }

  private async tryPlay(input: { base64: string; mimeType: string }): Promise<string | null> {
    try {
      await this.deps.playAudio(input);
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }

  private async loadSound(path: string): Promise<LoadSoundResult> {
    try {
      return await this.deps.loadSound(path);
    } catch {
      return { ok: false, error: "read-failed" };
    }
  }

  async testSound(kind: AlertKind, path: string): Promise<SoundOutcome> {
    const outcome: SoundOutcome = { played: "none", fileError: null, playerError: null };
    if (this.disposed) return outcome;
    if (path) {
      const file = await this.loadSound(path);
      if (this.disposed) return outcome;
      if (file.ok) {
        const { base64, mimeType } = file;
        outcome.playerError = await this.tryPlay({ base64, mimeType });
        if (this.disposed) return outcome;
        if (outcome.playerError === null) return { ...outcome, played: "custom" };
      } else {
        outcome.fileError = file.error;
      }
    }
    const builtinError = await this.tryPlay({ base64: chimeBase64(kind), mimeType: "audio/wav" });
    if (!this.disposed && builtinError === null) outcome.played = "builtin";
    outcome.playerError ??= builtinError;
    return outcome;
  }

  private planContext(host: HostSummary, signal: AlertSignal, source: AlertSource) {
    return {
      windowFocused: this.deps.isWindowFocused(),
      agentFocused:
        signal.source === "agent" && this.deps.isAgentFocused(attentionTarget(signal.event, host.serverId)),
      floatingReady: this.deps.desktopPlatform() === "win32",
      source,
    };
  }

  private async projectId(host: HostSummary, workspaceId: string | null, settings: AlertSettings): Promise<string | null> {
    if (workspaceId === null || Object.keys(settings.projectRules).length === 0) return null;
    return this.observer.projectId(host.serverId, workspaceId);
  }

  private async alertSource(host: HostSummary, signal: AlertSignal, agent: AgentInfo | null, settings: AlertSettings): Promise<AlertSource> {
    const projectId = await this.projectId(host, signalWorkspaceId(signal, agent?.workspaceId ?? null), settings);
    return { provider: agent?.provider ?? null, projectId, subagent: agent?.subagent ?? false };
  }

  private agentInfo(host: HostSummary, signal: AlertSignal): Promise<AgentInfo | null> {
    return signal.source === "agent" ? this.observer.agentInfo(host.serverId, signal.event.agentId) : Promise.resolve(null);
  }

  private async plan(host: HostSummary, signal: AlertSignal, settings: AlertSettings) {
    const agent = await this.agentInfo(host, signal);
    const source = await this.alertSource(host, signal, agent, settings);
    return { agent, plan: planAlert(settings, signalKind(signal), this.planContext(host, signal, source)) };
  }

  private async deliver(host: HostSummary, signal: AlertSignal): Promise<void> {
    try {
      const settings = await this.deps.readSettings();
      if (!this.leading() || !settings) return;
      const kind = signalKind(signal);
      const { agent, plan } = await this.plan(host, signal, settings);
      if (!this.leading() || isSilentPlan(plan)) return;
      if (!(await this.elected(host)) || !this.leading()) return;
      if (plan.sound !== null) void this.testSound(kind, plan.sound).catch(() => {});
      await this.deliverCard(host, signal, agent, settings, plan.visual);
    } catch {}
  }

  private describe(host: HostSummary, signal: AlertSignal, agent: AgentInfo | null): AlertCard {
    if (signal.source === "terminal") return describeTerminalAlert({ event: signal.event, host, sequence: ++this.sequence });
    return describeAlert({ event: signal.event, host, agentTitle: agent?.title ?? null, sequence: ++this.sequence });
  }

  private async deliverCard(
    host: HostSummary, signal: AlertSignal, agent: AgentInfo | null, settings: AlertSettings, surface: AlertPlan["visual"],
  ): Promise<void> {
    const theme = this.deps.theme();
    if (!theme || surface === "none") return;
    const card = this.describe(host, signal, agent);
    const request = presentation(card, theme, settings);
    if (surface === "floating" && await this.showFloating(request) === null) return;
    this.showToast(request);
  }

  private leading(): boolean {
    return !this.disposed && this.deps.isLeader();
  }

  rank(): string | null {
    return this.key;
  }

  syncRole(): void {
    this.observer.setHosts(this.leading() ? this.hosts : []);
  }

  setHosts(hosts: readonly HostSummary[]): void {
    this.hosts = hosts;
    this.hostStatus = new Map(hosts.map((host) => [host.serverId, host.status]));
    this.syncRole();
    const online = this.onlineIds().sort().join(",");
    if (online === this.onlineHostIds) return;
    this.onlineHostIds = online;
    this.report();
  }

  private async sampleSettings(): Promise<AlertSettings> {
    try {
      return await this.deps.readSettings() ?? SAMPLE_SETTINGS;
    } catch {
      return SAMPLE_SETTINGS;
    }
  }

  async testToast(): Promise<TestOutcome> {
    const theme = this.deps.theme();
    if (!theme) return { ok: false, reason: "no-theme" };
    const settings = await this.sampleSettings();
    if (this.disposed) return { ok: false, reason: "no-toast-surface" };
    const request = presentation(sampleCard("completion", ++this.sequence), theme, settings);
    return this.showToast(request) ? { ok: true } : { ok: false, reason: "no-toast-surface" };
  }

  async testFloating(): Promise<TestOutcome> {
    if (this.deps.desktopPlatform() !== "win32") return { ok: false, reason: "unsupported-platform" };
    const theme = this.deps.theme();
    if (!theme) return { ok: false, reason: "no-theme" };
    const settings = await this.sampleSettings();
    if (this.disposed) return { ok: false, reason: "helper-failed" };
    const reason = await this.showFloating(presentation(sampleCard("completion", ++this.sequence), theme, settings));
    return reason ? { ok: false, reason } : { ok: true };
  }

  dispose(): void {
    this.disposed = true;
    clearInterval(this.timer);
    this.removeUseListener();
    if (this.useTimer) clearTimeout(this.useTimer);
    this.presence?.release();
    this.presence = null;
    this.setKey(null);
    this.observer.dispose();
    this.releaseStream();
  }
}

export function createAlertsRuntime(deps: AlertsRuntimeDeps): AlertsRuntime {
  const runtime = new Runtime(deps);
  return {
    setHosts: runtime.setHosts.bind(runtime),
    rank: runtime.rank.bind(runtime),
    syncRole: runtime.syncRole.bind(runtime),
    showFloatingHere: runtime.showFloatingHere.bind(runtime),
    testSound: runtime.testSound.bind(runtime),
    testToast: runtime.testToast.bind(runtime),
    testFloating: runtime.testFloating.bind(runtime),
    dispose: runtime.dispose.bind(runtime),
  };
}
