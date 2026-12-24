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

function pruneExpiredClaims(claims: Map<string, EventClaim[]>, currentNow: number): void {
  let total = 0;
  for (const [key, queue] of claims) {
    let write = 0;
    for (const claim of queue) {
      if (claim.expiresAt > currentNow) queue[write++] = claim;
    }
    queue.length = write;
    if (queue.length === 0) {
      claims.delete(key);
    } else {
      total += queue.length;
    }
  }
  while (total > EVENT_CLAIM_LIMIT) {
    const oldest = claims.entries().next().value;
    if (!oldest) break;
    const [key, queue] = oldest;
    queue.shift();
    total--;
    if (queue.length === 0) claims.delete(key);
  }
}

function clearClaimsFor(
  claims: Map<string, EventClaim[]>,
  clientId: ClientId,
  retainedHosts?: ReadonlySet<HostId>,
): void {
  for (const [key, queue] of claims) {
    let write = 0;
    for (const claim of queue) {
      const keep = claim.clientId !== clientId || (retainedHosts !== undefined && retainedHosts.has(claim.hostId));
      if (keep) queue[write++] = claim;
    }
    queue.length = write;
    if (queue.length === 0) claims.delete(key);
  }
}

function recordClaim(claims: Map<string, EventClaim[]>, eventKey: string, claim: EventClaim): void {
  const queue = claims.get(eventKey);
  if (queue) {
    queue.push(claim);
  } else {
    claims.set(eventKey, [claim]);
  }
}

export function createElection(now: () => number = Date.now): Election {
  // Detached entries stay so a window that reconnects keeps its rank.
  const clients = new Map<ClientId, Entry>();
  const claimedEvents = new Map<string, EventClaim[]>();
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
        const queue = claimedEvents.get(eventKey);
        if (queue) {
          // FIFO claim queue matches each client to the earliest unseen occurrence without clobbering in-flight events.
          for (let i = 0; i < queue.length; ) {
            const existing = queue[i]!;
            const owner = clients.get(existing.clientId);
            const valid =
              owner !== undefined &&
              owner.attachments > 0 &&
              (!hasListeningClient || owner.hostIds.has(hostId)) &&
              isWithinIdleTimeout(owner, currentNow, idleTimeoutMs);
            if (!valid) {
              queue.splice(i, 1);
              continue;
            }
            if (!existing.seen.has(clientId)) {
              existing.seen.add(clientId);
              return existing.clientId === clientId;
            }
            i += 1;
          }
          if (queue.length === 0) claimedEvents.delete(eventKey);
        }
      }
      if (!hasListeningClient) {
        if (eventKey && clients.get(clientId)?.attachments) {
          recordClaim(claimedEvents, eventKey, {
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
        recordClaim(claimedEvents, eventKey, {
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
