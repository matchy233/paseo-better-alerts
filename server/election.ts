import type { ElectAlertInput, ReportClientInput } from "../shared/contracts";

interface Entry {
  joined: number;
  focusedAt: number;
  hostIds: Set<string>;
}

export interface Election {
  attach(clientId: string, signal: AbortSignal): void;
  report(input: ReportClientInput): void;
  elect(input: ElectAlertInput): boolean;
}

export function createElection(): Election {
  const clients = new Map<string, Entry>();
  let counter = 0;
  return {
    attach(clientId, signal) {
      if (signal.aborted) return;
      const entry: Entry = { joined: ++counter, focusedAt: 0, hostIds: new Set() };
      clients.set(clientId, entry);
      signal.addEventListener("abort", () => {
        if (clients.get(clientId) === entry) clients.delete(clientId);
      }, { once: true });
    },
    report({ clientId, focused, hostIds }) {
      const entry = clients.get(clientId);
      if (!entry) return;
      entry.hostIds = new Set(hostIds);
      if (focused) entry.focusedAt = ++counter;
    },
    elect({ clientId, hostId }) {
      let winner: [string, Entry] | undefined;
      for (const candidate of clients) {
        const [, entry] = candidate;
        if (!entry.hostIds.has(hostId)) continue;
        const [, best] = winner ?? [];
        const better = !best || entry.focusedAt > best.focusedAt ||
          (entry.focusedAt === best.focusedAt && best.focusedAt === 0 && entry.joined < best.joined);
        if (better) winner = candidate;
      }
      return !winner || winner[0] === clientId;
    },
  };
}

export interface PresenceContext {
  push(event: Record<string, never>): Promise<void>;
  signal: AbortSignal;
}

export function createElectionHandlers(election: Election) {
  return {
    presence({ clientId }: { clientId: string }, context: PresenceContext): void {
      // Must return nothing: stock closes a subscription whose handler returns a promise once it settles.
      election.attach(clientId, context.signal);
      void context.push({}).catch(() => {});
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
