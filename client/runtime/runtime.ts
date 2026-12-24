import { floatingThemeFor, type AlertCard, type AlertThemeColors } from "../../shared/alerts";
import {
  attentionTarget, describeAlert, describeTerminalAlert, sampleCard, signalEventKey, signalKind, signalWorkspaceId,
  type AlertSignal,
} from "./attention";
import { chimeBase64 } from "./chimes";
import type {
  FloatingFailure, LoadSoundResult, NotificationSoundsInfo, NotificationSoundsInfoInput, ResolveNotificationSoundResult,
  SoundError, SystemSound,
} from "../../shared/contracts";
import { toCssFontFamily } from "../../shared/font";
import { createFloatingSession, type FloatingSession } from "./floating-session";
import { createHostObserver, type AgentInfo, type HostObserver, type HostSummary } from "./observer";
import { createPresence, type Presence } from "./presence";
import { isSilentPlan, planAlert, type AlertPlan, type AlertSource } from "./routing";
import { AlertSettingsSchema, resolveCorner, type AlertKind, type AlertSettings, type SoundSource } from "../../shared/settings";
import type { HostId, ProjectId, WorkspaceId } from "../../shared/ids";
import type {
  AlertsRuntimeDeps, FloatingRequest, FloatingSurface, SystemNotificationFailure, ToastCardRequest,
} from "./ports";

export type { AlertsRuntimeDeps, FloatingRequest, FloatingSurface } from "./ports";

export interface SoundOutcome {
  played: "custom" | "builtin" | "notification-sounds" | "none";
  fileError: SoundError | null;
  playerError: string | null;
  silencedBySource?: boolean;
}
export type TestOutcome =
  | { ok: true }
  | { ok: false; reason: FloatingFailure | SystemNotificationFailure | "no-theme" | "no-toast-surface" };

export interface AlertsRuntime {
  setHosts(hosts: readonly HostSummary[]): void;
  /** The daemon key while presence is attached; the window's copies elect the lowest as leader. */
  rank(): string | null;
  syncRole(): void;
  showFloatingHere(request: FloatingRequest): Promise<FloatingFailure | null>;
  listSystemSounds(): Promise<SystemSound[]>;
  notificationSoundsInfo(input?: NotificationSoundsInfoInput): Promise<NotificationSoundsInfo>;
  testSound(kind: AlertKind, soundPath: string): Promise<SoundOutcome>;
  testEventSound(kind: AlertKind, soundPath: string, soundSource: SoundSource): Promise<SoundOutcome>;
  testToast(): Promise<TestOutcome>;
  testFloating(): Promise<TestOutcome>;
  testSystemNotification(): Promise<TestOutcome>;
  prepareSystemNotifications(): void;
  dispose(): void;
}

const SAMPLE_SETTINGS = AlertSettingsSchema.parse({});
const EMPTY_NOTIFICATION_SOUNDS_INFO: NotificationSoundsInfo = {
  available: false,
  pluginInstalled: false,
  pluginEnabled: false,
  settingsFound: false,
  settingsEnabled: false,
  hasSounds: false,
  sounds: [],
};
const FLOATING_PLATFORMS: ReadonlySet<string | null> = new Set(["win32", "darwin"]);
export { USE_REPORT_INTERVAL_MS } from "./presence";

// A Windows daemon on another machine answers no-window, so any other failure says more about why no card showed.
function mostUseful(failures: readonly FloatingFailure[]): FloatingFailure {
  return failures.find((failure) => failure !== "no-window") ?? "no-window";
}

interface PresentationInput {
  card: AlertCard;
  theme: AlertThemeColors;
  settings: AlertSettings;
  hostFont: string | null;
  platform: string | null;
}

function presentation({ card, theme, settings, hostFont, platform }: PresentationInput): FloatingRequest {
  return {
    card,
    theme: floatingThemeFor(card.kind, theme),
    corner: resolveCorner(settings.floatingCorner, platform),
    fontFamily: toCssFontFamily([settings.fontFamily, hostFont]),
    durationMs: settings.autoDismissSeconds * 1000,
    maxCards: settings.maxStackedCards,
  };
}

class Runtime {
  private sequence = 0;
  private readonly floating: FloatingSession;
  private readonly observer: HostObserver;
  private readonly timer: ReturnType<typeof setInterval>;
  private readonly presence: Presence;
  private hosts: readonly HostSummary[] = [];
  private hostStatus = new Map<HostId, string>();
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

  private onlineIds(): HostId[] {
    return [...this.hostStatus].filter(([, status]) => status === "online").map(([id]) => id);
  }

  private floatingSupported(): boolean {
    return FLOATING_PLATFORMS.has(this.deps.desktopPlatform());
  }

  private async prewarm(): Promise<void> {
    try {
      if (!this.floatingSupported()) return;
      const settings = await this.deps.readSettings();
      if (!this.lifetime.signal.aborted && settings?.backgroundSurface === "floating") await this.floating.prepare();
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

  private async showSystemNotification(
    card: AlertCard,
    options: { requestPermission: boolean; onError?: () => void },
  ): Promise<SystemNotificationFailure | null> {
    if (this.lifetime.signal.aborted) return "notifications-failed";
    try {
      return await this.deps.showSystemNotification({
        card,
        requestPermission: options.requestPermission,
        signal: this.lifetime.signal,
        onError: options.onError,
        onPress: () => {
          if (!this.lifetime.signal.aborted && card.target) this.deps.openTarget(card.target);
        },
      });
    } catch {
      return "notifications-failed";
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
        signal.source === "agent" && this.deps.isAgentFocused(attentionTarget(signal.event, host.hostId)),
      floatingReady: this.floatingSupported(),
      systemNotificationReady: this.deps.systemNotificationsSupported(),
      source,
    };
  }

  private async resolveProject(input: {
    host: HostSummary;
    signal: AlertSignal;
    agent: AgentInfo | null;
    workspaceId: WorkspaceId | null;
    settings: AlertSettings;
  }): Promise<{ projectId: ProjectId | null; projectLookupFailed: boolean }> {
    const { host, signal, agent, workspaceId, settings } = input;
    const needsProject =
      Object.keys(settings.projectRules).length > 0 || settings.soundSource === "notification-sounds";
    if (!needsProject) return { projectId: null, projectLookupFailed: false };
    if (signal.source === "agent" && agent === null) {
      return { projectId: null, projectLookupFailed: true };
    }
    if (workspaceId !== null) {
      const lookup = await this.observer.projectId(host.hostId, workspaceId);
      return lookup.ok
        ? { projectId: lookup.projectId, projectLookupFailed: false }
        : { projectId: null, projectLookupFailed: true };
    }
    if (signal.source === "agent") {
      if (!agent?.cwd) return { projectId: null, projectLookupFailed: true };
      const lookup = await this.observer.projectIdForCwd(host.hostId, agent.cwd);
      return lookup.ok
        ? { projectId: lookup.projectId, projectLookupFailed: false }
        : { projectId: null, projectLookupFailed: true };
    }
    return { projectId: null, projectLookupFailed: false };
  }

  private async alertSource(input: {
    host: HostSummary; signal: AlertSignal; agent: AgentInfo | null; settings: AlertSettings;
  }): Promise<{ source: AlertSource; projectLookupFailed: boolean }> {
    const { host, signal, agent, settings } = input;
    const workspaceId = signalWorkspaceId(signal, agent?.workspaceId ?? null);
    const { projectId, projectLookupFailed } = await this.resolveProject({
      host, signal, agent, workspaceId, settings,
    });
    return {
      source: { provider: agent?.provider ?? null, projectId, subagent: agent?.subagent ?? false },
      projectLookupFailed,
    };
  }

  private agentInfo(host: HostSummary, signal: AlertSignal): Promise<AgentInfo | null> {
    return signal.source === "agent" ? this.observer.agentInfo(host.hostId, signal.event.agentId) : Promise.resolve(null);
  }

  private async resolveNotificationSound(
    kind: AlertKind,
    source: Pick<AlertSource, "provider" | "projectId"> & { projectLookupFailed?: boolean },
  ): Promise<ResolveNotificationSoundResult> {
    if (!this.deps.resolveNotificationSound) return { status: "fallback" };
    try {
      return await this.deps.resolveNotificationSound({
        kind,
        provider: source.provider,
        projectId: source.projectId,
        ...(source.projectLookupFailed ? { projectLookupFailed: true } : {}),
      });
    } catch {
      return { status: "fallback" };
    }
  }

  async playEventSound(
    kind: AlertKind,
    path: string,
    soundSource: SoundSource,
    source: Pick<AlertSource, "provider" | "projectId"> & { projectLookupFailed?: boolean },
  ): Promise<SoundOutcome> {
    if (this.lifetime.signal.aborted) return { played: "none", fileError: null, playerError: null };
    if (soundSource === "notification-sounds") {
      const resolved = await this.resolveNotificationSound(kind, source);
      if (this.lifetime.signal.aborted) return { played: "none", fileError: null, playerError: null };
      if (resolved.status === "silent") {
        return { played: "none", fileError: null, playerError: null, silencedBySource: true };
      }
      if (resolved.status === "play") {
        const playerError = await this.tryPlay({ base64: resolved.base64, mimeType: resolved.mimeType });
        if (this.lifetime.signal.aborted) return { played: "none", fileError: null, playerError: null };
        if (playerError === null) return { played: "notification-sounds", fileError: null, playerError: null };
        const builtinError = await this.tryPlay({ base64: chimeBase64(kind), mimeType: "audio/wav" });
        return {
          played: !this.lifetime.signal.aborted && builtinError === null ? "builtin" : "none",
          fileError: null,
          playerError,
        };
      }
    }
    return this.testSound(kind, path);
  }

  testEventSound(kind: AlertKind, path: string, soundSource: SoundSource): Promise<SoundOutcome> {
    return this.playEventSound(kind, path, soundSource, { provider: null, projectId: null });
  }

  notificationSoundsInfo(input?: NotificationSoundsInfoInput): Promise<NotificationSoundsInfo> {
    if (!this.deps.notificationSoundsInfo) return Promise.resolve(EMPTY_NOTIFICATION_SOUNDS_INFO);
    return this.deps.notificationSoundsInfo(input).catch(() => EMPTY_NOTIFICATION_SOUNDS_INFO);
  }

  private async plan(input: { host: HostSummary; signal: AlertSignal; settings: AlertSettings }) {
    const { host, signal, settings } = input;
    const agent = await this.agentInfo(host, signal);
    const kind = signalKind(signal, agent?.permissionKind ?? null);
    const { source, projectLookupFailed } = await this.alertSource({ host, signal, agent, settings });
    return {
      agent,
      kind,
      source,
      projectLookupFailed,
      plan: planAlert(settings, kind, this.planContext({ host, signal, source })),
    };
  }

  private async deliver(host: HostSummary, signal: AlertSignal): Promise<void> {
    try {
      const settings = await this.deps.readSettings();
      if (!this.leading() || !settings) return;
      // Elect before local planning/suppression so every listening window consumes per-event claims symmetrically.
      if (!(await this.presence.isElected(host.hostId, {
        idleTimeoutMs: settings.idleTimeoutMinutes * 60_000,
        eventKey: signalEventKey(host.hostId, signal),
      })) || !this.leading()) return;
      if (settings.muted || settings.mode === "off") return;
      const { agent, kind, source, projectLookupFailed, plan } = await this.plan({ host, signal, settings });
      if (!this.leading() || isSilentPlan(plan)) return;
      if (plan.sound !== null) {
        void this.playEventSound(kind, plan.sound, settings.soundSource, { ...source, projectLookupFailed }).catch(() => {});
      }
      await this.deliverCard({ host, signal, agent, kind, settings, surface: plan.visual });
    } catch {}
  }

  private describe(input: { host: HostSummary; signal: AlertSignal; agent: AgentInfo | null; kind: AlertKind }): AlertCard {
    const { host, signal, agent, kind } = input;
    if (signal.source === "terminal") return describeTerminalAlert({ event: signal.event, host, sequence: ++this.sequence });
    return describeAlert({ event: signal.event, host, agentTitle: agent?.title ?? null, kind, sequence: ++this.sequence });
  }

  private showToastForCard(card: AlertCard, settings: AlertSettings): boolean {
    const theme = this.deps.theme();
    if (!theme) return false;
    return this.showToast(
      presentation({
        card,
        theme,
        settings,
        hostFont: this.deps.hostFontFamily(),
        platform: this.deps.osPlatform(),
      }),
    );
  }

  private async deliverCard(input: {
    host: HostSummary;
    signal: AlertSignal;
    agent: AgentInfo | null;
    kind: AlertKind;
    settings: AlertSettings;
    surface: AlertPlan["visual"];
  }): Promise<void> {
    const { host, signal, agent, kind, settings, surface } = input;
    if (surface === "none") return;
    const card = this.describe({ host, signal, agent, kind });
    if (
      surface === "system" &&
      await this.showSystemNotification(card, {
        requestPermission: false,
        onError: () => {
          if (!this.lifetime.signal.aborted) this.showToastForCard(card, settings);
        },
      }) === null
    ) {
      return;
    }
    const theme = this.deps.theme();
    if (!theme) return;
    const request = presentation({
      card,
      theme,
      settings,
      hostFont: this.deps.hostFontFamily(),
      platform: this.deps.osPlatform(),
    });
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
    this.hostStatus = new Map(hosts.map((host) => [host.hostId, host.status]));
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
    const request = presentation({
      card: sampleCard("completion", ++this.sequence),
      theme,
      settings,
      hostFont: this.deps.hostFontFamily(),
      platform: this.deps.osPlatform(),
    });
    return this.showToast(request) ? { ok: true } : { ok: false, reason: "no-toast-surface" };
  }

  async testFloating(): Promise<TestOutcome> {
    if (!this.floatingSupported()) return { ok: false, reason: "unsupported-platform" };
    const theme = this.deps.theme();
    if (!theme) return { ok: false, reason: "no-theme" };
    const settings = await this.sampleSettings();
    if (this.lifetime.signal.aborted) return { ok: false, reason: "helper-failed" };
    const reason = await this.showFloating(
      presentation({
        card: sampleCard("completion", ++this.sequence),
        theme,
        settings,
        hostFont: this.deps.hostFontFamily(),
        platform: this.deps.osPlatform(),
      }),
    );
    return reason ? { ok: false, reason } : { ok: true };
  }

  async testSystemNotification(): Promise<TestOutcome> {
    if (!this.deps.systemNotificationsSupported()) return { ok: false, reason: "notifications-unsupported" };
    if (this.lifetime.signal.aborted) return { ok: false, reason: "notifications-failed" };
    const reason = await this.showSystemNotification(sampleCard("completion", ++this.sequence), {
      requestPermission: true,
    });
    return reason ? { ok: false, reason } : { ok: true };
  }

  prepareSystemNotifications(): void {
    if (!this.lifetime.signal.aborted) this.deps.requestSystemNotificationPermission?.();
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
    listSystemSounds: () => deps.listSystemSounds(),
    notificationSoundsInfo: runtime.notificationSoundsInfo.bind(runtime),
    testSound: runtime.testSound.bind(runtime),
    testEventSound: runtime.testEventSound.bind(runtime),
    testToast: runtime.testToast.bind(runtime),
    testFloating: runtime.testFloating.bind(runtime),
    testSystemNotification: runtime.testSystemNotification.bind(runtime),
    prepareSystemNotifications: runtime.prepareSystemNotifications.bind(runtime),
    dispose: runtime.dispose.bind(runtime),
  };
}
