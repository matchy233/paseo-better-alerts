import {
  ATTENTION_EVENT, AttentionEventSchema, PermissionKindSchema, TERMINAL_ATTENTION_EVENT, TerminalAttentionEventSchema,
  type AlertSignal, type PermissionKind,
} from "./attention";
import {
  ProjectIdSchema, WorkspaceIdSchema, type AgentId, type HostId, type ProjectId, type WorkspaceId,
} from "../../shared/ids";

export const OBSERVED_EVENTS = [ATTENTION_EVENT, TERMINAL_ATTENTION_EVENT] as const;
export type ObservedEvent = (typeof OBSERVED_EVENTS)[number];

export interface HostSummary {
  hostId: HostId;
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
    ref(agentId: AgentId): {
      refresh(): Promise<unknown>;
      current(): {
        title?: string | null;
        provider?: string;
        workspaceId?: string;
        labels?: Readonly<Record<string, string>>;
        pendingPermissions?: readonly { kind?: string }[];
      } | null;
    };
  };
  workspaces: {
    ref(workspaceId: WorkspaceId): { refresh(): Promise<{ projectId: string } | null> };
  };
}

export interface AgentInfo {
  title: string | null;
  provider: string | null;
  workspaceId: WorkspaceId | null;
  subagent: boolean;
  permissionKind: PermissionKind | null;
}

const PARENT_AGENT_ID_LABEL = "paseo.parent-agent-id";
const LOOKUP_TIMEOUT_MS = 1500;
export type ResolveApi = (hostId: HostId) => AttentionApi;

export interface HostObserver {
  setHosts(hosts: readonly HostSummary[]): void;
  sync(): void;
  agentInfo(hostId: HostId, agentId: AgentId): Promise<AgentInfo | null>;
  projectId(hostId: HostId, workspaceId: WorkspaceId): Promise<ProjectId | null>;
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
  private hosts = new Map<HostId, HostSummary>();
  private readonly feeds = new Map<HostId, Feed>();
  private disposed = false;

  constructor(private readonly deps: ObserverDeps) {}

  private drop(hostId: HostId): void {
    const feed = this.feeds.get(hostId);
    if (!feed) return;
    this.feeds.delete(hostId);
    feed.unsubscribe?.();
    void feed.subscription.release().catch(() => {});
  }

  private open(hostId: HostId, api: AttentionApi): void {
    const subscription = api.observeEvents([...OBSERVED_EVENTS], { notifications: false });
    const feed: Feed = { api, subscription };
    this.feeds.set(hostId, feed);
    const unsubscribe = subscription.subscribe({
      snapshot() {},
      update: (message) => {
        if (this.feeds.get(hostId) !== feed) return;
        const host = this.hosts.get(hostId);
        const signal = parseSignal(message);
        if (host && signal) this.deps.onAttention(host, signal);
      },
      error: () => {
        if (this.feeds.get(hostId) === feed) this.drop(hostId);
      },
    });
    if (this.feeds.get(hostId) === feed) feed.unsubscribe = unsubscribe;
    else unsubscribe();
  }

  sync(): void {
    for (const hostId of this.feeds.keys()) {
      if (!this.hosts.has(hostId)) this.drop(hostId);
    }
    for (const hostId of this.hosts.keys()) {
      try {
        const api = this.deps.resolveApi(hostId);
        if (this.feeds.get(hostId)?.api === api) continue;
        this.drop(hostId);
        this.open(hostId, api);
      } catch {
        this.drop(hostId);
      }
    }
  }

  setHosts(summaries: readonly HostSummary[]): void {
    if (this.disposed) return;
    this.hosts = new Map(summaries.map((host) => [host.hostId, host]));
    this.sync();
  }

  private async lookup<T>(hostId: HostId, read: (api: AttentionApi) => Promise<T | null>): Promise<T | null> {
    const feed = this.feeds.get(hostId);
    if (!feed) return null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), LOOKUP_TIMEOUT_MS); });
      return await Promise.race([read(feed.api), timeout]);
    } catch {
      return null;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  agentInfo(hostId: HostId, agentId: AgentId): Promise<AgentInfo | null> {
    return this.lookup(hostId, async (api) => {
      const ref = api.agents.ref(agentId);
      await ref.refresh();
      const agent = ref.current();
      if (!agent) return null;
      const workspaceId = WorkspaceIdSchema.safeParse(agent.workspaceId);
      const latestPermission = agent.pendingPermissions?.at(-1)?.kind;
      const permissionKind = PermissionKindSchema.safeParse(latestPermission);
      return {
        title: agent.title ?? null,
        provider: agent.provider ?? null,
        workspaceId: workspaceId.success ? workspaceId.data : null,
        subagent: Boolean(agent.labels?.[PARENT_AGENT_ID_LABEL]),
        permissionKind: permissionKind.success ? permissionKind.data : null,
      };
    });
  }

  async projectId(hostId: HostId, workspaceId: WorkspaceId): Promise<ProjectId | null> {
    const projectId = await this.lookup(hostId, async (api) => (await api.workspaces.ref(workspaceId).refresh())?.projectId ?? null);
    const parsed = ProjectIdSchema.safeParse(projectId);
    return parsed.success ? parsed.data : null;
  }

  dispose(): void {
    this.disposed = true;
    this.hosts.clear();
    for (const hostId of this.feeds.keys()) this.drop(hostId);
  }
}

export function createHostObserver(deps: ObserverDeps): HostObserver {
  const observer = new Observer(deps);
  return {
    setHosts: observer.setHosts.bind(observer),
    sync: observer.sync.bind(observer),
    agentInfo: observer.agentInfo.bind(observer),
    projectId: observer.projectId.bind(observer),
    dispose: observer.dispose.bind(observer),
  };
}
