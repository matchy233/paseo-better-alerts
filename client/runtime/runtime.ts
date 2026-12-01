import { floatingThemeFor, type AgentTarget, type AlertCard, type AlertTarget, type AlertThemeColors, type FloatingTheme } from "../../shared/alerts";
import {
  attentionTarget, describeAlert, describeTerminalAlert, sampleCard, signalKind, signalWorkspaceId, type AlertSignal,
} from "./attention";
import { chimeBase64 } from "./chimes";
import type {
  ElectAlertInput, FloatingClick, FloatingFailure, FloatingOutcome, LoadSoundResult, ReportClientInput, ShowFloatingInput, SoundError,
} from "../../shared/contracts";
import { createFloatingSession, type FloatingSession } from "./floating-session";
import { createHostObserver, type AgentInfo, type HostObserver, type HostSummary, type ResolveApi } from "./observer";
import { createPresence, type Presence } from "./presence";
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

const SAMPLE_SETTINGS = AlertSettingsSchema.parse({});
export { USE_REPORT_INTERVAL_MS } from "./presence";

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
  private sequence = 0;
  private readonly floating: FloatingSession;
  private readonly observer: HostObserver;
  private readonly timer: ReturnType<typeof setInterval>;
  private readonly presence: Presence;
  private hosts: readonly HostSummary[] = [];
  private hostStatus = new Map<string, string>();
  private readonly lifetime = new AbortController();
  private readonly ownSurface: FloatingSurface = { showFloating: (request) => this.showFloatingHere(request) };
  private lastSurface: FloatingSurface | null = null;

  constructor(private readonly deps: AlertsRuntimeDeps) {
    this.observer = createHostObserver({ resolveApi: deps.resolveApi, onAttention: (host, signal) => this.deliver(host, signal) });
    this.timer = setInterval(() => {
      this.observer.sync();
    }, 5000);
    this.presence = createPresence({ port: deps, clientId: deps.clientId, signal: this.lifetime.signal });
    this.floating = createFloatingSession({ port: deps, clientId: deps.clientId, signal: this.lifetime.signal });
    void this.prewarm();
  }

  private onlineIds(): string[] {
    return [...this.hostStatus].filter(([, status]) => status === "online").map(([id]) => id);
  }

  private async prewarm(): Promise<void> {
    try {
      if (this.deps.desktopPlatform() !== "win32") return;
      const settings = await this.deps.readSettings();
      if (!this.lifetime.signal.aborted && settings?.floatingEnabled) await this.floating.prepare();
    } catch {}
  }

  showFloatingHere(request: FloatingRequest): Promise<FloatingFailure | null> {
    return this.floating.show(request);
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
      if (this.lifetime.signal.aborted) return "helper-failed";
      if (failure === null) {
        this.lastSurface = surface;
        return null;
      }
      failures.push(failure);
    }
    return mostUseful(failures);
  }
  private showToast(request: Omit<ToastCardRequest, "onPress">): boolean {
    if (this.lifetime.signal.aborted) return false;
    try {
      return this.deps.showToast({
        ...request,
        onPress: () => {
          if (!this.lifetime.signal.aborted && request.card.target) this.deps.openTarget(request.card.target);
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
    if (this.lifetime.signal.aborted) return outcome;
    if (path) {
      const file = await this.loadSound(path);
      if (this.lifetime.signal.aborted) return outcome;
      if (file.ok) {
        const { base64, mimeType } = file;
        outcome.playerError = await this.tryPlay({ base64, mimeType });
        if (this.lifetime.signal.aborted) return outcome;
        if (outcome.playerError === null) return { ...outcome, played: "custom" };
      } else {
        outcome.fileError = file.error;
      }
    }
    const builtinError = await this.tryPlay({ base64: chimeBase64(kind), mimeType: "audio/wav" });
    if (!this.lifetime.signal.aborted && builtinError === null) outcome.played = "builtin";
    outcome.playerError ??= builtinError;
    return outcome;
  }

  private planContext(input: { host: HostSummary; signal: AlertSignal; source: AlertSource }) {
    const { host, signal, source } = input;
    return {
      windowFocused: this.deps.isWindowFocused(),
      agentFocused:
        signal.source === "agent" && this.deps.isAgentFocused(attentionTarget(signal.event, host.serverId)),
      floatingReady: this.deps.desktopPlatform() === "win32",
      source,
    };
  }

  private async projectId(input: { host: HostSummary; workspaceId: string | null; settings: AlertSettings }): Promise<string | null> {
    const { host, workspaceId, settings } = input;
    if (workspaceId === null || Object.keys(settings.projectRules).length === 0) return null;
    return this.observer.projectId(host.serverId, workspaceId);
  }

  private async alertSource(input: {
    host: HostSummary; signal: AlertSignal; agent: AgentInfo | null; settings: AlertSettings;
  }): Promise<AlertSource> {
    const { host, signal, agent, settings } = input;
    const projectId = await this.projectId({ host, workspaceId: signalWorkspaceId(signal, agent?.workspaceId ?? null), settings });
    return { provider: agent?.provider ?? null, projectId, subagent: agent?.subagent ?? false };
  }

  private agentInfo(host: HostSummary, signal: AlertSignal): Promise<AgentInfo | null> {
    return signal.source === "agent" ? this.observer.agentInfo(host.serverId, signal.event.agentId) : Promise.resolve(null);
  }

  private async plan(input: { host: HostSummary; signal: AlertSignal; settings: AlertSettings }) {
    const { host, signal, settings } = input;
    const agent = await this.agentInfo(host, signal);
    const source = await this.alertSource({ host, signal, agent, settings });
    return { agent, plan: planAlert(settings, signalKind(signal), this.planContext({ host, signal, source })) };
  }

  private async deliver(host: HostSummary, signal: AlertSignal): Promise<void> {
    try {
      const settings = await this.deps.readSettings();
      if (!this.leading() || !settings) return;
      const kind = signalKind(signal);
      const { agent, plan } = await this.plan({ host, signal, settings });
      if (!this.leading() || isSilentPlan(plan)) return;
      if (!(await this.presence.isElected(host.serverId)) || !this.leading()) return;
      if (plan.sound !== null) void this.testSound(kind, plan.sound).catch(() => {});
      await this.deliverCard({ host, signal, agent, settings, surface: plan.visual });
    } catch {}
  }

  private describe(input: { host: HostSummary; signal: AlertSignal; agent: AgentInfo | null }): AlertCard {
    const { host, signal, agent } = input;
    if (signal.source === "terminal") return describeTerminalAlert({ event: signal.event, host, sequence: ++this.sequence });
    return describeAlert({ event: signal.event, host, agentTitle: agent?.title ?? null, sequence: ++this.sequence });
  }

  private async deliverCard(input: {
    host: HostSummary; signal: AlertSignal; agent: AgentInfo | null; settings: AlertSettings; surface: AlertPlan["visual"];
  }): Promise<void> {
    const { host, signal, agent, settings, surface } = input;
    const theme = this.deps.theme();
    if (!theme || surface === "none") return;
    const card = this.describe({ host, signal, agent });
    const request = presentation(card, theme, settings);
    if (surface === "floating" && await this.showFloating(request) === null) return;
    this.showToast(request);
  }

  private leading(): boolean {
    return !this.lifetime.signal.aborted && this.deps.isLeader();
  }

  rank(): string | null {
    return this.presence.rank();
  }

  syncRole(): void {
    this.observer.setHosts(this.leading() ? this.hosts : []);
  }

  setHosts(hosts: readonly HostSummary[]): void {
    this.hosts = hosts;
    this.hostStatus = new Map(hosts.map((host) => [host.serverId, host.status]));
    this.syncRole();
    this.presence.setOnlineHosts(this.onlineIds());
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
    if (this.lifetime.signal.aborted) return { ok: false, reason: "no-toast-surface" };
    const request = presentation(sampleCard("completion", ++this.sequence), theme, settings);
    return this.showToast(request) ? { ok: true } : { ok: false, reason: "no-toast-surface" };
  }

  async testFloating(): Promise<TestOutcome> {
    if (this.deps.desktopPlatform() !== "win32") return { ok: false, reason: "unsupported-platform" };
    const theme = this.deps.theme();
    if (!theme) return { ok: false, reason: "no-theme" };
    const settings = await this.sampleSettings();
    if (this.lifetime.signal.aborted) return { ok: false, reason: "helper-failed" };
    const reason = await this.showFloating(presentation(sampleCard("completion", ++this.sequence), theme, settings));
    return reason ? { ok: false, reason } : { ok: true };
  }

  dispose(): void {
    clearInterval(this.timer);
    this.lifetime.abort();
    this.observer.dispose();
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
