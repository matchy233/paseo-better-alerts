import { createWindowsDriver } from "./windows-driver";
import type { CaptureToken, WindowHandle } from "../../shared/ids";
import type { HelperCard } from "./protocol";

export type { HelperCard } from "./protocol";

export type CaptureResult =
  | { ok: true; hwnd: WindowHandle }
  | { ok: false; reason: "helper-failed" | "no-window" };

export interface FloatingDriver {
  readonly supported: boolean;
  capture(token: CaptureToken): Promise<CaptureResult>;
  show(card: HelperCard): Promise<boolean>;
  dismiss(key: string): void;
  onClick(listener: (key: string) => void): () => void;
  onDismiss(listener: (key: string) => void): () => void;
  onExit(listener: () => void): () => void;
  dispose(): Promise<void>;
}

export function createFloatingDriver(platform = process.platform): FloatingDriver {
  if (platform === "win32") return createWindowsDriver();

  const noop = () => {};
  return {
    supported: false,
    capture: async () => ({ ok: false, reason: "helper-failed" }),
    show: async () => false,
    dismiss: noop,
    onClick: () => noop,
    onDismiss: () => noop,
    onExit: () => noop,
    dispose: async () => {},
  };
}
