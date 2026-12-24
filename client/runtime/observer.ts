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
        cwd?: string;
        workspaceId?: string;
        labels?: Readonly<Record<string, string>>;
        pendingPermissions?: readonly { kind?: string }[];
      } | null;
    };
  };
  workspaces: {
    ref(workspaceId: WorkspaceId): { refresh(): Promise<{ projectId: string | null } | null> };
  };
  projects?: {
    list(): Promise<{ projects: readonly { projectId: string; projectRootPath: string }[] }>;
  };
}

export interface AgentInfo {
  title: string | null;
  provider: string | null;
  cwd: string | null;
  workspaceId: WorkspaceId | null;
  subagent: boolean;
  permissionKind: PermissionKind | null;
}

export type ProjectLookup =
  | { ok: true; projectId: ProjectId | null }
  | { ok: false };

const PARENT_AGENT_ID_LABEL = "paseo.parent-agent-id";
const LOOKUP_TIMEOUT_MS = 1500;
const PROJECT_LIST_CACHE_MS = 60_000;
export type ResolveApi = (hostId: HostId) => AttentionApi;

export interface HostObserver {
  setHosts(hosts: readonly HostSummary[]): void;
  sync(): void;
  agentInfo(hostId: HostId, agentId: AgentId): Promise<AgentInfo | null>;
  projectId(hostId: HostId, workspaceId: WorkspaceId): Promise<ProjectLookup>;
  projectIdForCwd(hostId: HostId, cwd: string): Promise<ProjectLookup>;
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

interface CachedProject {
  projectId: ProjectId;
  root: string;
}

function normalizeProjectPath(raw: string): string {
  const slashed = raw.trim().replace(/\\/g, "/");
  if (!slashed) return "";
  const isWindowsDrive = /^[A-Za-z]:(\/|$)/.test(slashed);
  const cased = isWindowsDrive ? slashed.toLowerCase() : slashed;
  if (cased === "/" || (isWindowsDrive && /^[a-z]:\/+$/.test(cased))) {
    return isWindowsDrive ? `${cased.slice(0, 2)}/` : "/";
  }
  return cased.replace(/\/+$/, "");
}

function matchProjectByCwd(projects: readonly CachedProject[], cwd: string): ProjectId | null {
  const normalized = normalizeProjectPath(cwd);
  if (!normalized) return null;
  let best: CachedProject | null = null;
  for (const project of projects) {
    const prefix = project.root.endsWith("/") ? project.root : `${project.root}/`;
    if (normalized === project.root || normalized.startsWith(prefix)) {
      if (!best || project.root.length > best.root.length) best = project;
    }
  }
  return best?.projectId ?? null;
}

class Observer {
  private hosts = new Map<HostId, HostSummary>();
  private readonly feeds = new Map<HostId, Feed>();
  private readonly projectCache = new Map<HostId, { fetchedAt: number; projects: readonly CachedProject[] }>();
  private disposed = false;

  constructor(private readonly deps: ObserverDeps) {}

  private drop(hostId: HostId): void {
    this.projectCache.delete(hostId);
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

  private async lookup<T>(
    hostId: HostId,
    read: (api: AttentionApi) => Promise<T>,
  ): Promise<{ ok: true; value: T } | { ok: false }> {
    const feed = this.feeds.get(hostId);
    if (!feed) return { ok: false };
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<{ ok: false }>((resolve) => {
        timer = setTimeout(() => resolve({ ok: false }), LOOKUP_TIMEOUT_MS);
      });
      return await Promise.race([
        read(feed.api).then((value): { ok: true; value: T } => ({ ok: true, value })),
        timeout,
      ]);
    } catch {
      return { ok: false };
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  async agentInfo(hostId: HostId, agentId: AgentId): Promise<AgentInfo | null> {
    const result = await this.lookup(hostId, async (api) => {
      const ref = api.agents.ref(agentId);
      await ref.refresh();
      const agent = ref.current();
      if (!agent) return null;
      const workspaceId = WorkspaceIdSchema.safeParse(agent.workspaceId);
      const latestPermission = agent.pendingPermissions?.at(-1)?.kind;
      const permissionKind = PermissionKindSchema.safeParse(latestPermission);
      const cwd = typeof agent.cwd === "string" && agent.cwd.trim() ? agent.cwd : null;
      return {
        title: agent.title ?? null,
        provider: agent.provider ?? null,
        cwd,
        workspaceId: workspaceId.success ? workspaceId.data : null,
        subagent: Boolean(agent.labels?.[PARENT_AGENT_ID_LABEL]),
        permissionKind: permissionKind.success ? permissionKind.data : null,
      };
    });
    return result.ok ? result.value : null;
  }

  async projectId(hostId: HostId, workspaceId: WorkspaceId): Promise<ProjectLookup> {
    const result = await this.lookup(hostId, async (api) => api.workspaces.ref(workspaceId).refresh());
    if (!result.ok || result.value === null) return { ok: false };
    if (result.value.projectId === null) return { ok: true, projectId: null };
    const parsed = ProjectIdSchema.safeParse(result.value.projectId);
    return parsed.success ? { ok: true, projectId: parsed.data } : { ok: false };
  }

  async projectIdForCwd(hostId: HostId, cwd: string): Promise<ProjectLookup> {
    if (!normalizeProjectPath(cwd)) return { ok: false };
    const now = Date.now();
    const cached = this.projectCache.get(hostId);
    if (cached && now - cached.fetchedAt < PROJECT_LIST_CACHE_MS) {
      return { ok: true, projectId: matchProjectByCwd(cached.projects, cwd) };
    }
    const result = await this.lookup(hostId, async (api) => {
      if (!api.projects) return null;
      return (await api.projects.list()).projects;
    });
    if (!result.ok || result.value === null) return { ok: false };
    const projects: CachedProject[] = [];
    for (const entry of result.value) {
      const parsedId = ProjectIdSchema.safeParse(entry.projectId);
      const root = normalizeProjectPath(entry.projectRootPath);
      if (parsedId.success && root) projects.push({ projectId: parsedId.data, root });
    }
    this.projectCache.set(hostId, { fetchedAt: Date.now(), projects });
    return { ok: true, projectId: matchProjectByCwd(projects, cwd) };
  }

  dispose(): void {
    this.disposed = true;
    this.hosts.clear();
    this.projectCache.clear();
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
    projectIdForCwd: observer.projectIdForCwd.bind(observer),
    dispose: observer.dispose.bind(observer),
  };
}
