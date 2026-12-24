import type { ElectAlertInput, ReportClientInput } from "../shared/contracts";
import type { ClientId, HostId } from "../shared/ids";

interface Entry {
  joined: number;
  attachedAtMs: number;
  usedSeq: number;
  usedAtMs: number | null;
  activeAtMs: number | null;
  hostIds: Set<HostId>;
  attachments: number;
}

export const DETACHED_LIMIT = 64;
// Exceeds the sequential 2 x 1500 ms agent/project lookup timeouts before elect() is called.
export const EVENT_CLAIM_TTL_MS = 5000;
export const ACTIVE_WINDOW_MS = 15_000;
const EVENT_CLAIM_LIMIT = 256;
const IDLE_JITTER_MS = 1000;

export interface Election {
  attach(clientId: ClientId, signal: AbortSignal): void;
  report(input: ReportClientInput): void;
  elect(input: ElectAlertInput): boolean;
}

function isWithinIdleTimeout(entry: Entry, currentNow: number, idleTimeoutMs: number): boolean {
  if (idleTimeoutMs <= 0) return true;
  const lastActiveAt = entry.activeAtMs ?? entry.attachedAtMs;
  return currentNow - lastActiveAt < idleTimeoutMs;
}

function isActiveNow(entry: Entry, currentNow: number): boolean {
  return entry.activeAtMs !== null && currentNow - entry.activeAtMs < ACTIVE_WINDOW_MS;
}

function pickWinner(
  clients: ReadonlyMap<ClientId, Entry>,
  hostId: HostId,
  currentNow: number,
  idleTimeoutMs: number,
): [ClientId, Entry] | undefined {
  let winner: [ClientId, Entry] | undefined;
  for (const candidate of clients) {
    const entry = candidate[1];
    if (
      entry.attachments > 0 &&
      entry.hostIds.has(hostId) &&
      isWithinIdleTimeout(entry, currentNow, idleTimeoutMs) &&
      (!winner || outranks(entry, winner[1], currentNow))
    ) {
      winner = candidate;
    }
  }
  return winner;
}

function compareNullableDesc(left: number | null, right: number | null): number {
  if (left === right) return 0;
  if (left === null) return -1;
  if (right === null) return 1;
  return left > right ? 1 : -1;
}

// Strict total order: currently active machine > most recently used window > recent idle activity > join order.
function outranks(entry: Entry, best: Entry, currentNow: number): boolean {
  const entryActive = isActiveNow(entry, currentNow);
  const bestActive = isActiveNow(best, currentNow);
  if (entryActive !== bestActive) return entryActive;
  const usedAtDiff = compareNullableDesc(entry.usedAtMs, best.usedAtMs);
  if (usedAtDiff !== 0) return usedAtDiff > 0;
  if (entry.usedSeq !== best.usedSeq) return entry.usedSeq > best.usedSeq;
  if (!entryActive) {
    const activeAtDiff = compareNullableDesc(entry.activeAtMs, best.activeAtMs);
    if (activeAtDiff !== 0) return activeAtDiff > 0;
  }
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
  hostId: HostId;
  expiresAt: number;
  seen: Set<ClientId>;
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

function clearClaimsFor(claims: Map<string, EventClaim>, clientId: ClientId, retainedHosts?: ReadonlySet<HostId>): void {
  for (const [key, claim] of claims) {
    if (claim.clientId === clientId && (!retainedHosts || !retainedHosts.has(claim.hostId))) {
      claims.delete(key);
    }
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
        entry = {
          joined: ++counter,
          attachedAtMs: now(),
          usedSeq: 0,
          usedAtMs: null,
          activeAtMs: null,
          hostIds: new Set(),
          attachments: 0,
        };
        clients.set(clientId, entry);
      }
      const attached = entry;
      attached.attachments++;
      signal.addEventListener("abort", () => {
        attached.attachments--;
        if (attached.attachments === 0) {
          clearClaimsFor(claimedEvents, clientId);
          forgetOldestDetached(clients);
        }
      }, { once: true });
    },
    report({ clientId, used, idleMs, hostIds }) {
      const entry = clients.get(clientId);
      if (!entry?.attachments) return;
      entry.hostIds = new Set(hostIds);
      clearClaimsFor(claimedEvents, clientId, entry.hostIds);
      const currentNow = now();
      if (used) {
        const nextActiveAt = currentNow - (idleMs ?? 0);
        if (entry.activeAtMs === null || nextActiveAt >= entry.activeAtMs) {
          entry.activeAtMs = nextActiveAt;
        }
        if (entry.usedAtMs === null || nextActiveAt >= entry.usedAtMs) {
          entry.usedAtMs = nextActiveAt;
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
      let hasListeningClient = false;
      for (const entry of clients.values()) {
        if (entry.attachments > 0 && entry.hostIds.has(hostId)) {
          hasListeningClient = true;
          break;
        }
      }
      if (eventKey) {
        pruneExpiredClaims(claimedEvents, currentNow);
        const existing = claimedEvents.get(eventKey);
        if (existing) {
          const owner = clients.get(existing.clientId);
          // A repeat call from a client already seen for this claim proves a new occurrence, so re-elect instead of renewing.
          if (
            !existing.seen.has(clientId) &&
            owner &&
            owner.attachments > 0 &&
            (!hasListeningClient || owner.hostIds.has(hostId)) &&
            isWithinIdleTimeout(owner, currentNow, idleTimeoutMs)
          ) {
            existing.seen.add(clientId);
            return existing.clientId === clientId;
          }
          claimedEvents.delete(eventKey);
        }
      }
      if (!hasListeningClient) {
        if (eventKey && clients.get(clientId)?.attachments) {
          claimedEvents.set(eventKey, {
            clientId,
            hostId,
            expiresAt: currentNow + EVENT_CLAIM_TTL_MS,
            seen: new Set([clientId]),
          });
        }
        return true;
      }
      const winner = pickWinner(clients, hostId, currentNow, idleTimeoutMs);
      if (!winner) return false;
      if (eventKey) {
        claimedEvents.set(eventKey, {
          clientId: winner[0],
          hostId,
          expiresAt: currentNow + EVENT_CLAIM_TTL_MS,
          seen: new Set([clientId]),
        });
      }
      return winner[0] === clientId;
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
