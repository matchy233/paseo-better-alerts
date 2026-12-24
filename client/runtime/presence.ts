import type { ReportClientInput } from "../../shared/contracts";
import type { PresencePort, StreamHandle } from "./ports";
import type { ClientId, HostId } from "../../shared/ids";

export const USE_REPORT_INTERVAL_MS = 5000;
const IDLE_JITTER_MS = 1000;

export interface Presence {
  setOnlineHosts(hostIds: readonly HostId[]): void;
  isElected(hostId: HostId, options?: { idleTimeoutMs?: number; eventKey?: string }): Promise<boolean>;
  rank(): string | null;
}

export function createPresence(input: { port: PresencePort; clientId: ClientId; signal: AbortSignal }): Presence {
  const { port, clientId, signal } = input;
  let presence: StreamHandle | null = null;
  let key: string | null = null;
  let attachSeq = 0;
  let onlineHostIds = "";
  let onlineIds: HostId[] = [];
  let useTimer: ReturnType<typeof setTimeout> | null = null;
  let usedSinceReport = false;
  let lastUseAt: number | null = null;
  let lastActivityAt: number | null = null;
  let seededFromSystem = false;

  const timer = setInterval(() => {
    openPresence();
    void syncSystemIdle().then((changed) => {
      if (changed) report(false);
    });
  }, USE_REPORT_INTERVAL_MS);
  const removeUseListener = port.onWindowUse(() => onUse());

  function setKey(next: string | null): void {
    if (next === key) return;
    key = next;
    port.rankChanged();
  }

  function dropPresence(opening: StreamHandle): void {
    if (presence !== opening) return;
    attachSeq += 1;
    presence = null;
    opening.release();
    setKey(null);
  }

  function finishAttach(nextKey: string | null): void {
    setKey(nextKey);
    report();
    void syncSystemIdle().then((changed) => {
      if (changed) report(false);
    });
  }

  function attached(opening: StreamHandle | undefined, nextKey: string | null): void {
    if (signal.aborted || !opening || presence !== opening) return;
    const seq = ++attachSeq;
    if (nextKey === null || nextKey === key || !port.beforeAttach) {
      finishAttach(nextKey);
      return;
    }
    void (async () => {
      const ok = await port.beforeAttach?.(nextKey).catch(() => false);
      if (signal.aborted || presence !== opening || attachSeq !== seq) return;
      if (!ok) {
        dropPresence(opening);
        return;
      }
      finishAttach(nextKey);
    })();
  }

  function openPresence(): void {
    if (signal.aborted || presence) return;
    let opening: StreamHandle | undefined;
    try {
      opening = port.openPresence(
        (nextKey) => attached(opening, nextKey),
        () => opening && dropPresence(opening),
      );
    } catch {
      return;
    }
    const stream = opening;
    presence = stream;
    stream.ready.catch(() => dropPresence(stream));
  }

  async function syncSystemIdle(): Promise<boolean> {
    if (signal.aborted || !port.systemIdleMs) return false;
    const idle = await port.systemIdleMs().catch(() => null);
    if (signal.aborted || idle === null) return false;
    const activeAt = Date.now() - idle;
    if (!seededFromSystem && lastActivityAt === null) {
      seededFromSystem = true;
      lastActivityAt = activeAt;
      return true;
    }
    seededFromSystem = true;
    if (lastActivityAt === null || activeAt > lastActivityAt + IDLE_JITTER_MS) {
      lastActivityAt = activeAt;
      return true;
    }
    return false;
  }

  function buildReport(used: boolean): ReportClientInput {
    // Explicit use reports carry elapsed time since the last in-app use, never a newer passive OS poll.
    const timestamp = used ? lastUseAt : lastActivityAt;
    const idleMs =
      timestamp === null
        ? used
          ? 0
          : undefined
        : Math.max(0, Math.round(Date.now() - timestamp));
    return idleMs === undefined
      ? { clientId, used, hostIds: onlineIds }
      : { clientId, used, idleMs, hostIds: onlineIds };
  }

  async function reportNow(used = false): Promise<void> {
    if (signal.aborted) return;
    await port.reportClient(buildReport(used)).catch(() => {});
  }

  function report(used = false): void {
    void reportNow(used);
  }

  function scheduleUseFlush(): void {
    useTimer = setTimeout(() => {
      useTimer = null;
      if (!usedSinceReport || signal.aborted) return;
      usedSinceReport = false;
      report(true);
      scheduleUseFlush();
    }, USE_REPORT_INTERVAL_MS);
  }

  function onUse(): void {
    if (signal.aborted) return;
    const now = Date.now();
    lastUseAt = now;
    lastActivityAt = now;
    if (useTimer) {
      usedSinceReport = true;
      return;
    }
    report(true);
    scheduleUseFlush();
  }

  signal.addEventListener("abort", () => {
    clearInterval(timer);
    removeUseListener();
    if (useTimer) clearTimeout(useTimer);
    const stream = presence;
    presence = null;
    stream?.release();
    setKey(null);
  }, { once: true });

  openPresence();

  return {
    setOnlineHosts(hostIds: readonly HostId[]): void {
      onlineIds = [...hostIds];
      const online = [...onlineIds].sort().join(",");
      if (online === onlineHostIds) return;
      onlineHostIds = online;
      report();
    },

    async isElected(hostId: HostId, options?: { idleTimeoutMs?: number; eventKey?: string }): Promise<boolean> {
      const idleTimeoutMs = options?.idleTimeoutMs ?? 0;
      const eventKey = options?.eventKey;
      try {
        if (await syncSystemIdle()) await reportNow(false);
        return await port.electAlert({
          clientId,
          hostId,
          ...(eventKey ? { eventKey } : {}),
          ...(idleTimeoutMs > 0 ? { idleTimeoutMs } : {}),
        });
      } catch {
        return true;
      }
    },

    rank(): string | null {
      return key;
    },
  };
}
