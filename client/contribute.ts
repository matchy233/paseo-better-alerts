import type { PluginClientContext } from "@getpaseo/plugin/client";
import { JUMP_SCREEN_ID, SETTINGS_SCREEN_ID } from "../shared/settings";
import { createAlertsRuntime, type AlertsRuntime } from "./runtime/runtime";
import { addAlertCommands } from "./commands";
import { createEffects, createSelfPeer } from "./effects";
import { createJumpScreen } from "./jump-screen";
import { createSettingsScreen } from "./settings/screen";
import { createSidebarItem } from "./sidebar-item";
import { clearToastCards } from "./web";
import { mountedWindow } from "./mounted-window";
import { alertsWindow, bootstrapBeforeAttach, followLeader, joinWindow, settingsRole } from "./window";

export function contributeAlerts(client: PluginClientContext): () => void {
  const mounted = mountedWindow();
  const shared = alertsWindow();
  let runtime: AlertsRuntime | null = null;
  const self = createSelfPeer(client, () => runtime, shared);
  const { deps, pendingJump } = createEffects(
    client,
    mounted,
    shared,
    self,
    (nextKey) => bootstrapBeforeAttach(shared, self, nextKey),
  );
  const created = createAlertsRuntime(deps);
  runtime = created;
  const leaveWindow = joinWindow(shared, mounted, self);
  const stopFollowing = followLeader(shared, self);
  const role = settingsRole(shared, self);
  const removers = [
    client.addSettingsScreen({
      id: SETTINGS_SCREEN_ID,
      title: "Better alerts",
      icon: "Bell",
      Component: createSettingsScreen(created, role),
    }),
    client.addScreen({
      id: JUMP_SCREEN_ID,
      title: (params) => (params.workspaceId ? "Open workspace" : "Open agent"),
      Component: createJumpScreen(pendingJump),
    }),
    client.addSidebarFooterItem({
      id: "alerts",
      title: "Alerts",
      Component: createSidebarItem({ mounted, openSettings: role.openLeaderSettings }),
    }),
    ...addAlertCommands({ client, runtime: created, mounted, shared, self }),
  ];
  return () => {
    for (const remove of removers) void remove();
    stopFollowing();
    leaveWindow();
    created.dispose();
    clearToastCards();
  };
}
