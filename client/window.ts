import type { PluginComposer, PluginComposerSelector } from "@getpaseo/plugin/client";
import type { ToastApi } from "@getpaseo/plugin/client/ui";
import type { AlertThemeColors } from "../shared/alerts";
import type { AgentId } from "../shared/ids";
import type { HostSummary } from "./runtime/observer";
import { byRank, createPeerRegistry, leads, type Peer, type PeerRegistry } from "./runtime/peers";
import { sameComposer } from "./runtime/routing";
import type { FloatingSurface } from "./runtime/ports";
import { copySettings, type SettingsStore } from "./runtime/settings-sync";

/** Shared by every copy in the window, including other builds: change the shape only with a new WINDOW_KEY. */
export interface WindowPeer extends Peer, FloatingSurface {
  syncRole(): void;
  setHosts(hosts: readonly HostSummary[]): void;
  composers(selector: PluginComposerSelector): readonly PluginComposer[];
  settings: SettingsStore;
  openSettings(): void;
}

export interface AlertsWindow {
  registry: PeerRegistry<WindowPeer>;
  hosts: readonly HostSummary[] | null;
  theme: AlertThemeColors | null;
  toast: ToastApi | null;
}

// Paseo loads one copy of this bundle per host into the same JS realm; only one copy's sidebar row mounts.
const WINDOW_KEY = Symbol.for("paseo-better-alerts.window.v2");

export function alertsWindow(scope: object = globalThis): AlertsWindow {
  const slots = scope as Record<symbol, AlertsWindow | undefined>;
  slots[WINDOW_KEY] ??= { registry: createPeerRegistry<WindowPeer>(), hosts: null, theme: null, toast: null };
  return slots[WINDOW_KEY];
}

export function joinWindow(shared: AlertsWindow, peer: WindowPeer): () => void {
  const unsubscribe = shared.registry.subscribe(() => peer.syncRole());
  const leave = shared.registry.join(peer);
  if (shared.hosts) peer.setHosts(shared.hosts);
  return () => {
    unsubscribe();
    leave();
  };
}

export function publishHosts(shared: AlertsWindow, hosts: readonly HostSummary[]): void {
  shared.hosts = hosts;
  for (const peer of shared.registry.peers()) peer.setHosts(hosts);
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

/** Runs followLeaderSettings every SETTINGS_FOLLOW_MS, one at a time; returns the stop function. */
export function followLeader(shared: AlertsWindow, self: WindowPeer): () => void {
  let following: Promise<unknown> | null = null;
  const timer = setInterval(() => {
    following ??= followLeaderSettings(shared, self).finally(() => { following = null; });
  }, SETTINGS_FOLLOW_MS);
  return () => clearInterval(timer);
}

/** Keeps a follower's rules in step, so it alerts the same way if it takes over. */
export async function followLeaderSettings(shared: AlertsWindow, self: WindowPeer): Promise<boolean> {
  const leader = shared.registry.leader();
  if (!leader || leader === self) return false;
  return copySettings(leader.settings, self.settings);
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
