import type { PluginComposer, PluginComposerSelector } from "@getpaseo/plugin/client";
import type { AgentId } from "../shared/ids";
import type { MountedWindow } from "./mounted-window";
import type { HostSummary } from "./runtime/observer";
import { byRank, createPeerRegistry, leads, type Peer, type PeerRegistry } from "./runtime/peers";
import { sameComposer } from "./runtime/routing";
import type { FloatingSurface } from "./runtime/ports";
import {
  isPersisted, pickAuthoritative, reconcileSettings, type SettingsStore, type StoredSettings,
} from "./runtime/settings-sync";

/** Shared by every copy in the window, including other builds: change the shape only with a new WINDOW_KEY. */
export interface WindowPeer extends Peer, FloatingSurface {
  syncRole(): void;
  setHosts(hosts: readonly HostSummary[]): void;
  composers(selector: PluginComposerSelector): readonly PluginComposer[];
  settings: SettingsStore;
  /** Pre-0.4.0-schema-compatible store (7-key events/rules without soundSource); omitted on 0.3.2 peers. */
  currentSettings?: SettingsStore;
  /** Full 0.4.0-schema store (includes soundSource); omitted on pre-0.4.0 peers. */
  v4Settings?: SettingsStore;
  openSettings(): void;
}

export function peerSettings(peer: WindowPeer): SettingsStore {
  return peer.v4Settings ?? peer.currentSettings ?? peer.settings;
}

export async function peerSettingSnapshots(shared: AlertsWindow): Promise<StoredSettings[]> {
  const peers = shared.registry.peers();
  const ranked = byRank(peers);
  const ordered = [...ranked, ...peers.filter((peer) => !ranked.includes(peer))];
  const snapshots = await Promise.all(ordered.map((peer) => peerSettings(peer).read().catch(() => null)));
  return snapshots.filter((stored): stored is StoredSettings => stored !== null && isPersisted(stored));
}

export interface AlertsWindow {
  registry: PeerRegistry<WindowPeer>;
}

// Paseo loads one copy of this bundle per host into the same JS realm; only one copy's sidebar row mounts.
const WINDOW_KEY = Symbol.for("paseo-better-alerts.window.v3");

export function alertsWindow(scope: object = globalThis): AlertsWindow {
  const slots = scope as Record<symbol, AlertsWindow | undefined>;
  slots[WINDOW_KEY] ??= { registry: createPeerRegistry<WindowPeer>() };
  return slots[WINDOW_KEY];
}

export function joinWindow(shared: AlertsWindow, mounted: MountedWindow, peer: WindowPeer): () => void {
  const stopRole = shared.registry.subscribe(() => peer.syncRole());
  const stopHosts = mounted.onHosts((hosts) => peer.setHosts(hosts));
  const leave = shared.registry.join(peer);
  const hosts = mounted.hosts();
  if (hosts) peer.setHosts(hosts);
  return () => {
    stopRole();
    stopHosts();
    leave();
  };
}

export function floatingPeers(shared: AlertsWindow, self: WindowPeer): WindowPeer[] {
  return byRank(shared.registry.peers()).filter((peer) => peer !== self);
}

export function actingCopy(shared: AlertsWindow, self: WindowPeer): WindowPeer {
  return shared.registry.leader() ?? self;
}

/** "alone" also covers several copies with no rank, because each of them then alerts on its own. */
export type Standing = "alone" | "leading" | "following";

export function standing(shared: AlertsWindow, self: WindowPeer): Standing {
  if (!leads(shared.registry, self)) return "following";
  return shared.registry.leader() === self && shared.registry.peers().length > 1 ? "leading" : "alone";
}

export interface SettingsRole {
  standing(): Standing;
  subscribe(listener: () => void): () => void;
  openLeaderSettings(): void;
}

export function settingsRole(shared: AlertsWindow, self: WindowPeer): SettingsRole {
  return {
    standing: () => standing(shared, self),
    subscribe: (listener) => shared.registry.subscribe(listener),
    openLeaderSettings: () => actingCopy(shared, self).openSettings(),
  };
}

export const SETTINGS_FOLLOW_MS = 5000;

/** Reconciles settings on leader/peer changes and every SETTINGS_FOLLOW_MS, one pass at a time. */
export function followLeader(shared: AlertsWindow, self: WindowPeer): () => void {
  let syncing: Promise<void> | null = null;
  let pending = false;
  let stopped = false;
  const run = (): void => {
    if (stopped) return;
    if (syncing) {
      pending = true;
      return;
    }
    syncing = syncWindowSettings(shared, self)
      .then(() => {})
      .finally(() => {
        syncing = null;
        if (stopped || !pending) return;
        pending = false;
        run();
      });
  };
  const onChange = () => {
    const peers = shared.registry.peers();
    const ranked = byRank(peers);
    if (ranked[0] === self && peers.length > 1) run();
  };
  const stopWatch = shared.registry.subscribe(onChange);
  const timer = setInterval(run, SETTINGS_FOLLOW_MS);
  onChange();
  return () => {
    stopped = true;
    stopWatch();
    clearInterval(timer);
  };
}

async function restoreMissingFrom(
  self: WindowPeer,
  ownRevision: string,
  others: readonly WindowPeer[],
): Promise<"restored" | "all-missing" | "blocked"> {
  const snapshots = await Promise.all(others.map((peer) => peerSettings(peer).read().catch(() => null)));
  const authoritative = pickAuthoritative(snapshots.filter((stored): stored is StoredSettings => stored !== null));
  if (authoritative) {
    return (await peerSettings(self).write(ownRevision, authoritative).catch(() => false)) ? "restored" : "blocked";
  }
  return snapshots.every((stored) => stored !== null) ? "all-missing" : "blocked";
}

async function rescueFromUnranked(
  shared: AlertsWindow,
  self: WindowPeer,
  unranked: readonly WindowPeer[],
): Promise<boolean> {
  if (unranked.length === 0) return false;
  const own = await peerSettings(self).read().catch(() => null);
  if (!own || isPersisted(own)) return false;
  const peers = shared.registry.peers().filter((peer) => peer !== self);
  const ranked = byRank(peers);
  const orderedOthers = [...ranked, ...peers.filter((peer) => !ranked.includes(peer))];
  return (await restoreMissingFrom(self, own.revision, orderedOthers)) === "restored";
}

/**
 * Runs once before publishing nextKey so a missing copy restores from any peer (including unranked
 * legacy followers) and a persisted copy reconciles in rank order without swapping unranked peers.
 */
export async function bootstrapBeforeAttach(
  shared: AlertsWindow,
  self: WindowPeer,
  nextKey: string,
): Promise<boolean> {
  const others = shared.registry.peers().filter((peer) => peer !== self);
  if (others.length === 0) return true;
  const own = await peerSettings(self).read().catch(() => null);
  if (!own) return false;
  const ranked = byRank(others);
  if (isPersisted(own)) {
    if (ranked.length === 0) return true;
    const ordered = byRank(
      [...ranked, self].map((peer) => ({ peer, rank: () => (peer === self ? nextKey : peer.rank()) })),
    ).map((entry) => entry.peer);
    await reconcileSettings(ordered.map(peerSettings), { resolvePeerSnapshots: () => peerSettingSnapshots(shared) });
    return true;
  }
  const orderedOthers = [...ranked, ...others.filter((peer) => !ranked.includes(peer))];
  return (await restoreMissingFrom(self, own.revision, orderedOthers)) !== "blocked";
}

/** Keeps ranked copies aligned with the newest persisted copy, and rescues a missing leader from unranked peers. */
export async function syncWindowSettings(shared: AlertsWindow, self: WindowPeer): Promise<boolean> {
  const peers = shared.registry.peers();
  const ranked = byRank(peers);
  const leader = ranked[0];
  if (!leader || !ranked.includes(self)) return false;
  const rescued = leader === self
    ? await rescueFromUnranked(shared, self, peers.filter((peer) => !ranked.includes(peer)))
    : false;
  if (ranked.length < 2) return rescued;
  // When an older peer leads, reconcile all ranked peers so upgraded followers merge against the newest upgraded copy.
  const targets = leader === self || !leader.v4Settings ? ranked : [leader, self];
  return (
    (await reconcileSettings(targets.map(peerSettings), { resolvePeerSnapshots: () => peerSettingSnapshots(shared) })) ||
    rescued
  );
}

export function composerFor(shared: AlertsWindow, agentId: AgentId): PluginComposer | undefined {
  for (const peer of shared.registry.peers()) {
    const [composer] = peer.composers({ agentId });
    if (composer) return composer;
  }
  return undefined;
}

export function isAgentFocused(shared: AlertsWindow, agentId: AgentId): boolean {
  return shared.registry.peers().some((peer) =>
    sameComposer(peer.composers({ focused: true }), peer.composers({ agentId })));
}
