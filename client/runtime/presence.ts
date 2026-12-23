import type { ReportClientInput } from "../../shared/contracts";
import type { PresencePort, StreamHandle } from "./ports";
import type { ClientId, HostId } from "../../shared/ids";

export const USE_REPORT_INTERVAL_MS = 5000;
const IDLE_JITTER_MS = 1000;

export interface Presence {
  setOnlineHosts(hostIds: readonly HostId[]): void;
  isElected(hostId: HostId, idleTimeoutMs?: number): Promise<boolean>;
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
    const idleMs = used
      ? 0
      : lastActivityAt === null
        ? undefined
        : Math.max(0, Math.round(Date.now() - lastActivityAt));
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

  function onUse(): void {
    if (signal.aborted) return;
    lastActivityAt = Date.now();
    if (useTimer) {
      usedSinceReport = true;
      return;
    }
    report(true);
    useTimer = setTimeout(() => {
      useTimer = null;
      if (!usedSinceReport) return;
      usedSinceReport = false;
      onUse();
    }, USE_REPORT_INTERVAL_MS);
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

    async isElected(hostId: HostId, idleTimeoutMs = 0): Promise<boolean> {
      try {
        if (await syncSystemIdle()) await reportNow(false);
        return await port.electAlert(
          idleTimeoutMs > 0 ? { clientId, hostId, idleTimeoutMs } : { clientId, hostId },
        );
      } catch {
        return true;
      }
    },

    rank(): string | null {
      return key;
    },
  };
}
