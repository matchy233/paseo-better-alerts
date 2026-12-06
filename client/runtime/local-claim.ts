import type { FloatingOutcome } from "../../shared/contracts";

export interface LocalClaimPort {
  desktopPlatform(): string | null;
  /** The serverId of the daemon this Paseo Desktop runs itself; null when it cannot be read. */
  desktopDaemonId(): Promise<string | null>;
  /** The serverId of the daemon this plugin copy's server runs in; null when it cannot be read. */
  serverDaemonId(): Promise<string | null>;
  claim(): Promise<FloatingOutcome>;
}

const NOT_HERE = { ok: false, reason: "no-window" } as const;

async function sameDaemon(port: LocalClaimPort): Promise<boolean> {
  try {
    const [desktop, server] = await Promise.all([port.desktopDaemonId(), port.serverDaemonId()]);
    return !!desktop && desktop === server;
  } catch {
    return false;
  }
}

/**
 * macOS cannot find a window by title without Screen Recording permission, so the title token proves nothing there:
 * the helper accepts any Paseo Desktop on its machine. Claim only when this window's own daemon is the server's.
 */
export async function claimLocalWindow(port: LocalClaimPort): Promise<FloatingOutcome> {
  if (port.desktopPlatform() === "darwin" && !(await sameDaemon(port))) return NOT_HERE;
  return port.claim();
}
