import { createMacDriver } from "./mac-driver";
import { createWindowsDriver } from "./windows-driver";
import type { CaptureToken, DaemonServerId, WindowHandle } from "../../shared/ids";
import type { HelperCard } from "./protocol";

export type { HelperCard } from "./protocol";

export type CaptureResult =
  | { ok: true; hwnd: WindowHandle }
  | { ok: false; reason: "helper-failed" | "no-window" };

/** desktopDaemonId: the daemon the claiming Paseo Desktop runs itself, or null when it has none or cannot tell. */
export interface CaptureRequest {
  token: CaptureToken;
  desktopDaemonId: DaemonServerId | null;
}

export interface FloatingDriver {
  readonly supported: boolean;
  /** A CSS color in the form the platform helper reads, or null when it cannot take it. */
  toColor(css: string): string | null;
  capture(request: CaptureRequest): Promise<CaptureResult>;
  show(card: HelperCard): Promise<boolean>;
  dismiss(key: string): void;
  onClick(listener: (key: string) => void): () => void;
  onDismiss(listener: (key: string) => void): () => void;
  onExit(listener: () => void): () => void;
  dispose(): Promise<void>;
}

export function createFloatingDriver(platform = process.platform): FloatingDriver {
  if (platform === "win32") return createWindowsDriver();
  if (platform === "darwin") return createMacDriver();

  const noop = () => {};
  return {
    supported: false,
    toColor: () => null,
    capture: async () => ({ ok: false, reason: "helper-failed" }),
    show: async () => false,
    dismiss: noop,
    onClick: () => noop,
    onDismiss: () => noop,
    onExit: () => noop,
    dispose: async () => {},
  };
}
