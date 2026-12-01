import type { ElectAlertInput, ReportClientInput } from "../shared/contracts";
import type { ClientId, HostId } from "../shared/ids";

interface Entry {
  joined: number;
  usedAt: number;
  hostIds: Set<HostId>;
  attachments: number;
}

export const DETACHED_LIMIT = 64;

export interface Election {
  attach(clientId: ClientId, signal: AbortSignal): void;
  report(input: ReportClientInput): void;
  elect(input: ElectAlertInput): boolean;
}

function pickWinner(clients: ReadonlyMap<ClientId, Entry>, hostId: HostId): ClientId | undefined {
  let winner: [ClientId, Entry] | undefined;
  for (const candidate of clients) {
    const entry = candidate[1];
    if (entry.attachments > 0 && entry.hostIds.has(hostId) && (!winner || outranks(entry, winner[1]))) winner = candidate;
  }
  return winner?.[0];
}

function outranks(entry: Entry, best: Entry): boolean {
  if (entry.usedAt !== best.usedAt) return entry.usedAt > best.usedAt;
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

export function createElection(): Election {
  // Detached entries stay so a window that reconnects keeps its rank.
  const clients = new Map<ClientId, Entry>();
  let counter = 0;
  return {
    attach(clientId, signal) {
      if (signal.aborted) return;
      let entry = clients.get(clientId);
      if (!entry) {
        entry = { joined: ++counter, usedAt: 0, hostIds: new Set(), attachments: 0 };
        clients.set(clientId, entry);
      }
      const attached = entry;
      attached.attachments++;
      signal.addEventListener("abort", () => {
        attached.attachments--;
        if (attached.attachments === 0) forgetOldestDetached(clients);
      }, { once: true });
    },
    report({ clientId, used, hostIds }) {
      const entry = clients.get(clientId);
      if (!entry?.attachments) return;
      entry.hostIds = new Set(hostIds);
      if (used) entry.usedAt = ++counter;
    },
    elect({ clientId, hostId }) {
      const winner = pickWinner(clients, hostId);
      return !winner || winner === clientId;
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
