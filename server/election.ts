import type { ElectAlertInput, ReportClientInput } from "../shared/contracts";
import type { ClientId, HostId } from "../shared/ids";

interface Entry {
  joined: number;
  attachedAtMs: number;
  usedSeq: number;
  activeAtMs: number | null;
  hostIds: Set<HostId>;
  attachments: number;
}

export const DETACHED_LIMIT = 64;
export const EVENT_CLAIM_TTL_MS = 5000;
const EVENT_CLAIM_LIMIT = 256;
const IDLE_JITTER_MS = 1000;

export interface Election {
  attach(clientId: ClientId, signal: AbortSignal): void;
  report(input: ReportClientInput): void;
  elect(input: ElectAlertInput): boolean;
}

function pickWinner(clients: ReadonlyMap<ClientId, Entry>, hostId: HostId): [ClientId, Entry] | undefined {
  let winner: [ClientId, Entry] | undefined;
  for (const candidate of clients) {
    const entry = candidate[1];
    if (entry.attachments > 0 && entry.hostIds.has(hostId) && (!winner || outranks(entry, winner[1]))) winner = candidate;
  }
  return winner;
}

function outranks(entry: Entry, best: Entry): boolean {
  if (entry.activeAtMs !== best.activeAtMs) {
    if (entry.activeAtMs === null) return false;
    if (best.activeAtMs === null) return true;
    return entry.activeAtMs > best.activeAtMs;
  }
  if (entry.usedSeq !== best.usedSeq) return entry.usedSeq > best.usedSeq;
  return entry.joined < best.joined;
}

function forgetOldestDetached(clients: Map<ClientId, Entry>): void {
  let excess = [...clients.values()].filter((entry) => entry.attachments === 0).length - DETACHED_LIMIT;
  for (const [clientId, entry] of clients) {
    if (excess <= 0) return;
    if (entry.attachments > 0) continue;
    clients.delete(clientId);
    excess--;
  }
}

interface EventClaim {
  clientId: ClientId;
  expiresAt: number;
}

function pruneExpiredClaims(claims: Map<string, EventClaim>, currentNow: number): void {
  for (const [key, claim] of claims) {
    if (claim.expiresAt <= currentNow) claims.delete(key);
  }
  while (claims.size > EVENT_CLAIM_LIMIT) {
    const oldest = claims.keys().next().value;
    if (oldest === undefined) break;
    claims.delete(oldest);
  }
}

export function createElection(now: () => number = Date.now): Election {
  // Detached entries stay so a window that reconnects keeps its rank.
  const clients = new Map<ClientId, Entry>();
  const claimedEvents = new Map<string, EventClaim>();
  let counter = 0;
  return {
    attach(clientId, signal) {
      if (signal.aborted) return;
      let entry = clients.get(clientId);
      if (!entry) {
        entry = { joined: ++counter, attachedAtMs: now(), usedSeq: 0, activeAtMs: null, hostIds: new Set(), attachments: 0 };
        clients.set(clientId, entry);
      }
      const attached = entry;
      attached.attachments++;
      signal.addEventListener("abort", () => {
        attached.attachments--;
        if (attached.attachments === 0) forgetOldestDetached(clients);
      }, { once: true });
    },
    report({ clientId, used, idleMs, hostIds }) {
      const entry = clients.get(clientId);
      if (!entry?.attachments) return;
      entry.hostIds = new Set(hostIds);
      const currentNow = now();
      if (used) {
        const nextActiveAt = currentNow - (idleMs ?? 0);
        if (entry.activeAtMs === null || nextActiveAt >= entry.activeAtMs) {
          entry.activeAtMs = nextActiveAt;
          entry.usedSeq = ++counter;
        }
        return;
      }
      if (idleMs !== undefined) {
        const nextActiveAt = currentNow - idleMs;
        // Filter <=1s quantization jitter from integer-second OS idle counters.
        if (entry.activeAtMs === null || nextActiveAt > entry.activeAtMs + IDLE_JITTER_MS) {
          entry.activeAtMs = nextActiveAt;
        }
      }
    },
    elect({ clientId, hostId, eventKey, idleTimeoutMs = 0 }) {
      const currentNow = now();
      if (eventKey) {
        pruneExpiredClaims(claimedEvents, currentNow);
        const existing = claimedEvents.get(eventKey);
        if (existing) return existing.clientId === clientId;
      }
      const winner = pickWinner(clients, hostId);
      if (!winner) {
        if (eventKey) claimedEvents.set(eventKey, { clientId, expiresAt: currentNow + EVENT_CLAIM_TTL_MS });
        return true;
      }
      const [winnerId, winnerEntry] = winner;
      if (winnerId !== clientId) return false;
      if (idleTimeoutMs > 0) {
        const lastActiveAt = winnerEntry.activeAtMs ?? winnerEntry.attachedAtMs;
        if (currentNow - lastActiveAt >= idleTimeoutMs) return false;
      }
      if (eventKey) claimedEvents.set(eventKey, { clientId, expiresAt: currentNow + EVENT_CLAIM_TTL_MS });
      return true;
    },
  };
}

export interface PresenceContext {
  push(event: { key: string }): Promise<void>;
  signal: AbortSignal;
}

export function createElectionHandlers(election: Election, key: string) {
  return {
    presence({ clientId }: { clientId: ClientId }, context: PresenceContext): void {
      // Must return nothing: stock closes a subscription whose handler returns a promise once it settles.
      election.attach(clientId, context.signal);
      void context.push({ key }).catch(() => {});
    },
    report(input: ReportClientInput): Record<string, never> {
      election.report(input);
      return {};
    },
    elect(input: ElectAlertInput): { alert: boolean } {
      return { alert: election.elect(input) };
    },
  };
}
