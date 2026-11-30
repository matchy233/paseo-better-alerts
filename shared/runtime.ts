import { floatingThemeFor, type AgentTarget, type AlertCard, type AlertTarget, type AlertThemeColors, type FloatingTheme } from "./alerts";
import { attentionTarget, describeAlert, describeTerminalAlert, sampleCard, signalKind, type AlertSignal } from "./attention";
import { chimeBase64 } from "./chimes";
import type {
  ClaimWindowResult, FloatingClick, FloatingFailure, LoadSoundResult, ShowFloatingInput, ShowFloatingResult, SoundError,
} from "./contracts";
import { createHostObserver, type HostSummary, type ResolveApi } from "./observer";
import { planAlert } from "./routing";
import { AlertSettingsSchema, type AlertKind, type AlertSettings, type FloatingCorner } from "./settings";

export interface ToastCardRequest {
  card: AlertCard;
  theme: FloatingTheme;
  corner: FloatingCorner;
  durationMs: number;
  maxCards: number;
  onPress(): void;
}

export interface ClickStream {
  ready: Promise<void>;
  release(): void;
}

export interface AlertsRuntimeDeps {
  clientId: string;
  resolveApi: ResolveApi;
  readSettings(): Promise<AlertSettings | null>;
  loadSound(path: string): Promise<LoadSoundResult>;
  playAudio(input: { base64: string; mimeType: string }): Promise<void>;
  claimWindow(): Promise<ClaimWindowResult>;
  showFloating(input: ShowFloatingInput): Promise<ShowFloatingResult>;
  openClickStream(onClick: (click: FloatingClick) => void, onClosed: () => void): ClickStream;
  desktopPlatform(): string | null;
  isWindowFocused(): boolean;
  isAgentFocused(target: AgentTarget): boolean;
  theme(): AlertThemeColors | null;
  showToast(request: ToastCardRequest): boolean;
  openTarget(target: AlertTarget): void;
}

export interface SoundOutcome {
  played: "custom" | "builtin" | "none";
  fileError: SoundError | null;
  playerError: string | null;
}
export type TestOutcome =
  | { ok: true }
  | { ok: false; reason: FloatingFailure | "not-desktop" | "no-theme" | "no-toast-surface" };

export interface AlertsRuntime {
  setHosts(hosts: readonly HostSummary[]): void;
  testSound(kind: AlertKind, soundPath: string): Promise<SoundOutcome>;
  testToast(): Promise<TestOutcome>;
  testFloating(): Promise<TestOutcome>;
  dispose(): void;
}

interface ClickSession {
  stream?: ClickStream;
  claimed: boolean;
}

const SAMPLE_SETTINGS = AlertSettingsSchema.parse({});

function presentation(card: AlertCard, theme: AlertThemeColors, settings: AlertSettings) {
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
  private readonly observer: ReturnType<typeof createHostObserver>;
  private readonly timer: ReturnType<typeof setInterval>;

  constructor(private readonly deps: AlertsRuntimeDeps) {
    this.observer = createHostObserver({ resolveApi: deps.resolveApi, onAttention: (host, signal) => this.deliver(host, signal) });
    this.timer = setInterval(this.observer.sync, 5000);
    void this.prewarm();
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
      current.claimed = result.claimed;
      return result.claimed ? null : result.reason ?? "helper-failed";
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

  private async showFloating(request: Omit<ShowFloatingInput, "clientId">): Promise<FloatingFailure | null> {
    const failure = await this.prepareFloating();
    if (this.disposed) return "helper-failed";
    if (failure) return failure;
    const attempted = this.session;
    if (!attempted?.claimed) return "no-click-stream";
    try {
      const result = await this.deps.showFloating({ ...request, clientId: this.deps.clientId });
      if (this.disposed) return "helper-failed";
      if (result.shown) return null;
      const reason = result.reason ?? "helper-failed";
      this.resetAfterFailure(reason, attempted);
      return reason;
    } catch {
      return "helper-failed";
    }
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

  private async deliver(host: HostSummary, signal: AlertSignal): Promise<void> {
    try {
      const settings = await this.deps.readSettings();
      if (this.disposed || !settings) return;
      const kind = signalKind(signal);
      const plan = planAlert(settings, kind, {
        windowFocused: this.deps.isWindowFocused(),
        agentFocused:
          signal.source === "agent" && this.deps.isAgentFocused(attentionTarget(signal.event, host.serverId)),
        floatingReady: this.deps.desktopPlatform() === "win32",
      });
      if (plan.sound) void this.testSound(kind, settings.events[kind].soundPath).catch(() => {});
      if (plan.visual === "none") return;

      await this.deliverCard(host, signal, settings, plan.visual);
    } catch {}
  }

  private async describe(host: HostSummary, signal: AlertSignal): Promise<AlertCard> {
    if (signal.source === "terminal") return describeTerminalAlert({ event: signal.event, host, sequence: ++this.sequence });
    const agentTitle = await this.observer.agentTitle(host.serverId, signal.event.agentId);
    return describeAlert({ event: signal.event, host, agentTitle, sequence: ++this.sequence });
  }

  private async deliverCard(host: HostSummary, signal: AlertSignal, settings: AlertSettings, surface: "toast" | "floating"): Promise<void> {
    const theme = this.deps.theme();
    if (!theme) return;
    const card = await this.describe(host, signal);
    if (this.disposed) return;
    const request = presentation(card, theme, settings);
    if (surface === "floating" && await this.showFloating(request) === null) return;
    this.showToast(request);
  }

  setHosts(hosts: readonly HostSummary[]): void {
    this.observer.setHosts(hosts);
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
    if (this.deps.desktopPlatform() !== "win32") return { ok: false, reason: "not-desktop" };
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
    this.observer.dispose();
    this.releaseStream();
  }
}

export function createAlertsRuntime(deps: AlertsRuntimeDeps): AlertsRuntime {
  const runtime = new Runtime(deps);
  return {
    setHosts: runtime.setHosts.bind(runtime),
    testSound: runtime.testSound.bind(runtime),
    testToast: runtime.testToast.bind(runtime),
    testFloating: runtime.testFloating.bind(runtime),
    dispose: runtime.dispose.bind(runtime),
  };
}
