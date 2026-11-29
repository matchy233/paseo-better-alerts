import { floatingThemeFor, type AlertCard, type AlertTarget, type AlertThemeColors, type FloatingTheme } from "./alerts";
import { attentionTarget, describeAlert, KIND_BY_REASON, sampleCard, type AttentionEvent } from "./attention";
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
  isAgentFocused(target: AlertTarget): boolean;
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
  testToast(): TestOutcome;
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

export function createAlertsRuntime(deps: AlertsRuntimeDeps): AlertsRuntime {
  let disposed = false;
  let sequence = 0;
  let session: ClickSession | null = null;
  let preparation: Promise<FloatingFailure | null> | undefined;
  const observer = createHostObserver({ resolveApi: deps.resolveApi, onAttention: deliver });
  const timer = setInterval(observer.sync, 5000);
  void prewarm();

  function releaseStream(): void {
    const stream = session?.stream;
    session = null;
    stream?.release();
  }

  async function openClickSession(): Promise<ClickSession | null> {
    const opening: ClickSession = { claimed: false };
    session = opening;
    try {
      opening.stream = deps.openClickStream(
        ({ target }) => {
          if (session === opening && target) deps.openTarget(target);
        },
        () => {
          if (session === opening) session = null;
        },
      );
      await opening.stream.ready;
    } catch {
      if (session === opening) releaseStream();
    }
    return session === opening ? opening : null;
  }

  async function prepare(): Promise<FloatingFailure | null> {
    if (disposed) return "helper-failed";
    const current = session ?? await openClickSession();
    if (disposed) return "helper-failed";
    if (!current || session !== current) return "no-click-stream";
    if (current.claimed) return null;
    try {
      const result = await deps.claimWindow();
      if (disposed) return "helper-failed";
      if (session !== current) return "no-click-stream";
      current.claimed = result.claimed;
      return result.claimed ? null : result.reason ?? "helper-failed";
    } catch {
      return "helper-failed";
    }
  }

  function prepareFloating(): Promise<FloatingFailure | null> {
    preparation ??= prepare().finally(() => { preparation = undefined; });
    return preparation;
  }

  async function prewarm(): Promise<void> {
    try {
      if (deps.desktopPlatform() !== "win32") return;
      const settings = await deps.readSettings();
      if (!disposed && settings?.floatingEnabled) await prepareFloating();
    } catch {}
  }

  function resetAfterFailure(reason: FloatingFailure, attempted: ClickSession | null): void {
    if (!attempted || session !== attempted) return;
    if (reason === "no-window") attempted.claimed = false;
    if (reason === "no-click-stream") releaseStream();
  }

  async function showFloating(request: Omit<ShowFloatingInput, "clientId">): Promise<FloatingFailure | null> {
    const failure = await prepareFloating();
    if (disposed) return "helper-failed";
    if (failure) return failure;
    const attempted = session;
    if (!attempted?.claimed) return "no-click-stream";
    try {
      const result = await deps.showFloating({ ...request, clientId: deps.clientId });
      if (disposed) return "helper-failed";
      if (result.shown) return null;
      const reason = result.reason ?? "helper-failed";
      resetAfterFailure(reason, attempted);
      return reason;
    } catch {
      return "helper-failed";
    }
  }

  function showToast(request: Omit<ToastCardRequest, "onPress">): boolean {
    if (disposed) return false;
    try {
      return deps.showToast({
        ...request,
        onPress() {
          if (!disposed && request.card.target) deps.openTarget(request.card.target);
        },
      });
    } catch {
      return false;
    }
  }

  async function tryPlay(input: { base64: string; mimeType: string }): Promise<string | null> {
    try {
      await deps.playAudio(input);
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }

  async function loadSound(path: string): Promise<LoadSoundResult> {
    try {
      return await deps.loadSound(path);
    } catch {
      return { ok: false, error: "read-failed" };
    }
  }

  async function playSound(kind: AlertKind, path: string): Promise<SoundOutcome> {
    const outcome: SoundOutcome = { played: "none", fileError: null, playerError: null };
    if (disposed) return outcome;
    if (path) {
      const file = await loadSound(path);
      if (disposed) return outcome;
      if (file.ok) {
        const { base64, mimeType } = file;
        outcome.playerError = await tryPlay({ base64, mimeType });
        if (disposed) return outcome;
        if (outcome.playerError === null) return { ...outcome, played: "custom" };
      } else {
        outcome.fileError = file.error;
      }
    }
    const builtinError = await tryPlay({ base64: chimeBase64(kind), mimeType: "audio/wav" });
    if (!disposed && builtinError === null) outcome.played = "builtin";
    outcome.playerError ??= builtinError;
    return outcome;
  }

  async function deliver(host: HostSummary, event: AttentionEvent): Promise<void> {
    try {
      const settings = await deps.readSettings();
      if (disposed || !settings) return;
      const kind = KIND_BY_REASON[event.reason];
      const plan = planAlert(settings, kind, {
        windowFocused: deps.isWindowFocused(),
        agentFocused: deps.isAgentFocused(attentionTarget(event, host.serverId)),
        floatingReady: deps.desktopPlatform() === "win32",
      });
      if (plan.sound) void playSound(kind, settings.events[kind].soundPath).catch(() => {});
      if (plan.visual === "none") return;

      const theme = deps.theme();
      if (!theme) return;
      const agentTitle = await observer.agentTitle(host.serverId, event.agentId);
      if (disposed) return;
      const request = presentation(describeAlert({ event, host, agentTitle, sequence: ++sequence }), theme, settings);
      if (plan.visual === "floating" && await showFloating(request) === null) return;
      if (!disposed) showToast(request);
    } catch {}
  }

  return {
    setHosts: observer.setHosts,
    testSound: playSound,
    testToast() {
      const theme = deps.theme();
      if (!theme) return { ok: false, reason: "no-theme" };
      const request = presentation(sampleCard("completion", ++sequence), theme, SAMPLE_SETTINGS);
      return showToast(request) ? { ok: true } : { ok: false, reason: "no-toast-surface" };
    },
    async testFloating() {
      if (deps.desktopPlatform() !== "win32") return { ok: false, reason: "not-desktop" };
      const theme = deps.theme();
      if (!theme) return { ok: false, reason: "no-theme" };
      const reason = await showFloating(presentation(sampleCard("completion", ++sequence), theme, SAMPLE_SETTINGS));
      return reason ? { ok: false, reason } : { ok: true };
    },
    dispose() {
      disposed = true;
      clearInterval(timer);
      observer.dispose();
      releaseStream();
    },
  };
}
