import type { PluginClientContext } from "@getpaseo/plugin/client";
import { JUMP_SCREEN_ID, SETTINGS_SCREEN_ID } from "../shared/settings";
import { createAlertsRuntime, type AlertsRuntime } from "../shared/runtime";
import { addAlertCommands } from "./commands";
import { createEffects, createSettingsStore } from "./effects";
import { createJumpScreen } from "./jump-screen";
import { createSettingsScreen } from "./settings-screen";
import { createSidebarItem } from "./sidebar-item";
import { clearToastCards } from "./web";
import { actingCopy, alertsWindow, followLeaderSettings, follows, joinWindow, type WindowPeer } from "./window";

const SETTINGS_FOLLOW_MS = 5000;

export function contributeAlerts(client: PluginClientContext): () => void {
  const shared = alertsWindow();
  let runtime: AlertsRuntime | null = null;
  const self: WindowPeer = {
    rank: () => runtime?.rank() ?? null,
    syncRole: () => runtime?.syncRole(),
    setHosts: (hosts) => runtime?.setHosts(hosts),
    composers: (selector) => client.composers(selector),
    showFloating: async (request) => runtime?.showFloatingHere(request) ?? "helper-failed",
    settings: createSettingsStore(client),
    openSettings: () => client.openSettings(SETTINGS_SCREEN_ID),
  };
  const { deps, pendingJump } = createEffects(client, shared, self);
  const created = createAlertsRuntime(deps);
  runtime = created;
  const leaveWindow = joinWindow(shared, self);
  let following: Promise<unknown> | null = null;
  const followTimer = setInterval(() => {
    following ??= followLeaderSettings(shared, self).finally(() => { following = null; });
  }, SETTINGS_FOLLOW_MS);
  const removers = [
    client.addSettingsScreen({
      id: SETTINGS_SCREEN_ID,
      title: "Better alerts",
      icon: "Bell",
      Component: createSettingsScreen(created, {
        follows: () => follows(shared, self),
        subscribe: (listener) => shared.registry.subscribe(listener),
        openLeaderSettings: () => actingCopy(shared, self).openSettings(),
      }),
    }),
    client.addScreen({
      id: JUMP_SCREEN_ID,
      title: (params) => (params.workspaceId ? "Open workspace" : "Open agent"),
      Component: createJumpScreen(pendingJump),
    }),
    client.addSidebarFooterItem({
      id: "alerts",
      title: "Alerts",
      Component: createSidebarItem({ shared, openSettings: () => actingCopy(shared, self).openSettings() }),
    }),
    ...addAlertCommands({ client, runtime: created, shared, self }),
  ];
  return () => {
    for (const remove of removers) void remove();
    clearInterval(followTimer);
    leaveWindow();
    created.dispose();
    clearToastCards();
  };
}
