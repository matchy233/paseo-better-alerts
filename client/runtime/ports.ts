import type { AgentTarget, AlertCard, AlertTarget, AlertThemeColors, FloatingTheme } from "../../shared/alerts";
import type {
  ElectAlertInput, FloatingClick, FloatingFailure, FloatingOutcome, LoadSoundResult, NotificationSoundsInfo,
  NotificationSoundsInfoInput, ReportClientInput, ResolveNotificationSoundInput, ResolveNotificationSoundResult,
  ShowFloatingInput, SystemSound,
} from "../../shared/contracts";
import type { AlertSettings, ResolvedCorner } from "../../shared/settings";
import type { ClientId } from "../../shared/ids";
import type { ResolveApi } from "./observer";

export interface ToastCardRequest {
  card: AlertCard;
  theme: FloatingTheme;
  corner: ResolvedCorner;
  fontFamily: string;
  durationMs: number;
  maxCards: number;
  onPress(): void;
}

export type SystemNotificationFailure = "notifications-unsupported" | "notifications-denied" | "notifications-failed";

export interface SystemNotificationRequest {
  card: AlertCard;
  onPress(): void;
  onError?(): void;
  requestPermission?: boolean;
  signal?: AbortSignal;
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
  systemIdleMs?(): Promise<number | null>;
  rankChanged(): void;
  beforeAttach?(nextKey: string): Promise<boolean>;
}
export interface FloatingPort {
  claimWindow(): Promise<FloatingOutcome>;
  showFloating(input: ShowFloatingInput): Promise<FloatingOutcome>;
  openClickStream(onClick: (click: FloatingClick) => void, onClosed: () => void): StreamHandle;
  openTarget(target: AlertTarget): void;
}
export interface SoundPort {
  loadSound(path: string): Promise<LoadSoundResult>;
  /** Sounds installed on this copy's plugin host; empty when it cannot be asked. */
  listSystemSounds(): Promise<SystemSound[]>;
  /** Optional Notification sounds catalog and status on this copy's plugin host. */
  notificationSoundsInfo?(input?: NotificationSoundsInfoInput): Promise<NotificationSoundsInfo>;
  /** Resolves an agent event sound from Notification sounds' own settings, rules, and volume. */
  resolveNotificationSound?(input: ResolveNotificationSoundInput): Promise<ResolveNotificationSoundResult>;
  playAudio(input: { base64: string; mimeType: string }): Promise<void>;
}
export interface SurfacePort {
  theme(): AlertThemeColors | null;
  hostFontFamily(): string | null;
  showToast(request: ToastCardRequest): boolean;
  systemNotificationsSupported(): boolean;
  requestSystemNotificationPermission?(): void;
  showSystemNotification(request: SystemNotificationRequest): Promise<SystemNotificationFailure | null>;
  isAgentFocused(target: AgentTarget): boolean;
  desktopPlatform(): string | null;
  osPlatform(): string | null;
}
export type AlertsRuntimeDeps = PresencePort & FloatingPort & SoundPort & SurfacePort & {
  clientId: ClientId;
  resolveApi: ResolveApi;
  readSettings(): Promise<AlertSettings | null>;
  isLeader(): boolean;
  /** The window's other copies, best first; each shows cards through its own daemon. */
  floatingPeers(): readonly FloatingSurface[];
};
