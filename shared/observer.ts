import {
  ATTENTION_EVENT, AttentionEventSchema, TERMINAL_ATTENTION_EVENT, TerminalAttentionEventSchema, type AlertSignal,
} from "./attention";

export const OBSERVED_EVENTS = [ATTENTION_EVENT, TERMINAL_ATTENTION_EVENT] as const;
export type ObservedEvent = (typeof OBSERVED_EVENTS)[number];

export interface HostSummary {
  serverId: string;
  label: string;
  status: string;
}

export interface AttentionObserver {
  snapshot(value: unknown): void;
  update(message: { type: string; payload?: unknown }): void;
  error?(error: unknown): void;
}

export interface AttentionSubscription {
  subscribe(observer: AttentionObserver): () => void;
  release(): Promise<void>;
}

export interface AttentionApi {
  observeEvents(events: ObservedEvent[], options?: { notifications?: boolean }): AttentionSubscription;
  agents: {
    ref(agentId: string): {
      refresh(): Promise<unknown>;
      current(): { title?: string | null } | null;
    };
  };
}
export type ResolveApi = (serverId: string) => AttentionApi;

export interface HostObserver {
  setHosts(hosts: readonly HostSummary[]): void;
  sync(): void;
  agentTitle(serverId: string, agentId: string): Promise<string | null>;
  dispose(): void;
}

interface Feed {
  api: AttentionApi;
  subscription: AttentionSubscription;
  unsubscribe?: () => void;
}

interface ObserverDeps {
  resolveApi: ResolveApi;
  onAttention(host: HostSummary, signal: AlertSignal): void;
}

function parseSignal(message: { type: string; payload?: unknown }): AlertSignal | null {
  if (message.type === ATTENTION_EVENT) {
    const parsed = AttentionEventSchema.safeParse(message.payload);
    return parsed.success ? { source: "agent", event: parsed.data } : null;
  }
  if (message.type === TERMINAL_ATTENTION_EVENT) {
    const parsed = TerminalAttentionEventSchema.safeParse(message.payload);
    return parsed.success ? { source: "terminal", event: parsed.data } : null;
  }
  return null;
}

class Observer {
  private hosts = new Map<string, HostSummary>();
  private readonly feeds = new Map<string, Feed>();
  private disposed = false;

  constructor(private readonly deps: ObserverDeps) {}

  private drop(serverId: string): void {
    const feed = this.feeds.get(serverId);
    if (!feed) return;
    this.feeds.delete(serverId);
    feed.unsubscribe?.();
    void feed.subscription.release().catch(() => {});
  }

  private open(serverId: string, api: AttentionApi): void {
    const subscription = api.observeEvents([...OBSERVED_EVENTS], { notifications: false });
    const feed: Feed = { api, subscription };
    this.feeds.set(serverId, feed);
    const unsubscribe = subscription.subscribe({
      snapshot() {},
      update: (message) => {
        if (this.feeds.get(serverId) !== feed) return;
        const host = this.hosts.get(serverId);
        const signal = parseSignal(message);
        if (host && signal) this.deps.onAttention(host, signal);
      },
      error: () => {
        if (this.feeds.get(serverId) === feed) this.drop(serverId);
      },
    });
    if (this.feeds.get(serverId) === feed) feed.unsubscribe = unsubscribe;
    else unsubscribe();
  }

  sync(): void {
    for (const serverId of this.feeds.keys()) {
      if (!this.hosts.has(serverId)) this.drop(serverId);
    }
    for (const serverId of this.hosts.keys()) {
      try {
        const api = this.deps.resolveApi(serverId);
        if (this.feeds.get(serverId)?.api === api) continue;
        this.drop(serverId);
        this.open(serverId, api);
      } catch {
        this.drop(serverId);
      }
    }
  }

  setHosts(summaries: readonly HostSummary[]): void {
    if (this.disposed) return;
    this.hosts = new Map(summaries.map((host) => [host.serverId, host]));
    this.sync();
  }

  async agentTitle(serverId: string, agentId: string): Promise<string | null> {
    const feed = this.feeds.get(serverId);
    if (!feed) return null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const ref = feed.api.agents.ref(agentId);
      const timeout = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), 1500); });
      return await Promise.race([ref.refresh().then(() => ref.current()?.title ?? null), timeout]);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  dispose(): void {
    this.disposed = true;
    this.hosts.clear();
    for (const serverId of this.feeds.keys()) this.drop(serverId);
  }
}

export function createHostObserver(deps: ObserverDeps): HostObserver {
  const observer = new Observer(deps);
  return {
    setHosts: observer.setHosts.bind(observer),
    sync: observer.sync.bind(observer),
    agentTitle: observer.agentTitle.bind(observer),
    dispose: observer.dispose.bind(observer),
  };
}
