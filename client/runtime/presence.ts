import type { PresencePort, StreamHandle } from "./ports";
import type { ClientId, HostId } from "../../shared/ids";

export const USE_REPORT_INTERVAL_MS = 5000;

export interface Presence {
  setOnlineHosts(hostIds: readonly HostId[]): void;
  isElected(hostId: HostId): Promise<boolean>;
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

  const timer = setInterval(() => {
    openPresence();
  }, 5000);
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

  function attached(opening: StreamHandle | undefined, nextKey: string | null): void {
    if (signal.aborted || !opening || presence !== opening) return;
    const seq = ++attachSeq;
    if (nextKey === null || nextKey === key || !port.beforeAttach) {
      setKey(nextKey);
      report();
      return;
    }
    void (async () => {
      const ok = await port.beforeAttach?.(nextKey).catch(() => false);
      if (signal.aborted || presence !== opening || attachSeq !== seq) return;
      if (!ok) {
        dropPresence(opening);
        return;
      }
      setKey(nextKey);
      report();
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

  function onUse(): void {
    if (signal.aborted) return;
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

  function report(used = false): void {
    if (signal.aborted) return;
    void port
      .reportClient({ clientId, used, hostIds: onlineIds })
      .catch(() => {});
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

    async isElected(hostId: HostId): Promise<boolean> {
      try {
        return await port.electAlert({ clientId, hostId });
      } catch {
        return true;
      }
    },

    rank(): string | null {
      return key;
    },
  };
}
