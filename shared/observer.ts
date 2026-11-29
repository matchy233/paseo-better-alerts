import { ATTENTION_EVENT, AttentionEventSchema, type AttentionEvent } from "./attention";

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
  observeEvents(events: (typeof ATTENTION_EVENT)[], options?: { notifications?: boolean }): AttentionSubscription;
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

export function createHostObserver(deps: {
  resolveApi: ResolveApi;
  onAttention(host: HostSummary, event: AttentionEvent): void;
}): HostObserver {
  let hosts = new Map<string, HostSummary>();
  const feeds = new Map<string, Feed>();
  let disposed = false;

  function drop(serverId: string): void {
    const feed = feeds.get(serverId);
    if (!feed) return;
    feeds.delete(serverId);
    feed.unsubscribe?.();
    void feed.subscription.release().catch(() => {});
  }

  function open(serverId: string, api: AttentionApi): void {
    const subscription = api.observeEvents([ATTENTION_EVENT], { notifications: false });
    const feed: Feed = { api, subscription };
    feeds.set(serverId, feed);
    const unsubscribe = subscription.subscribe({
      snapshot() {},
      update(message) {
        if (feeds.get(serverId) !== feed || message.type !== ATTENTION_EVENT) return;
        const host = hosts.get(serverId);
        const parsed = AttentionEventSchema.safeParse(message.payload);
        if (host && parsed.success) deps.onAttention(host, parsed.data);
      },
      error() {
        if (feeds.get(serverId) === feed) drop(serverId);
      },
    });
    if (feeds.get(serverId) === feed) feed.unsubscribe = unsubscribe;
    else unsubscribe();
  }

  function sync(): void {
    for (const serverId of feeds.keys()) {
      if (!hosts.has(serverId)) drop(serverId);
    }
    for (const serverId of hosts.keys()) {
      try {
        const api = deps.resolveApi(serverId);
        if (feeds.get(serverId)?.api === api) continue;
        drop(serverId);
        open(serverId, api);
      } catch {
        drop(serverId);
      }
    }
  }

  return {
    setHosts(summaries) {
      if (disposed) return;
      hosts = new Map(summaries.map((host) => [host.serverId, host]));
      sync();
    },
    sync,
    async agentTitle(serverId, agentId) {
      const feed = feeds.get(serverId);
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
    },
    dispose() {
      disposed = true;
      hosts.clear();
      for (const serverId of feeds.keys()) drop(serverId);
    },
  };
}
