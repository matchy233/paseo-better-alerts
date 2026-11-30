import type { PluginClientContext } from "@getpaseo/plugin/client";
import { JUMP_SCREEN_ID, SETTINGS_SCREEN_ID } from "../shared/settings";
import { createAlertsRuntime } from "../shared/runtime";
import { addAlertCommands } from "./commands";
import { createEffects } from "./effects";
import { createJumpScreen } from "./jump-screen";
import { createSettingsScreen } from "./settings-screen";
import { createSidebarItem } from "./sidebar-item";
import { clearToastCards } from "./web";

export function contributeAlerts(client: PluginClientContext): () => void {
  const { deps, mounted, pendingJump } = createEffects(client);
  const runtime = createAlertsRuntime(deps);
  const removers = [
    client.addSettingsScreen({
      id: SETTINGS_SCREEN_ID,
      title: "Better alerts",
      icon: "Bell",
      Component: createSettingsScreen(runtime),
    }),
    client.addScreen({
      id: JUMP_SCREEN_ID,
      title: (params) => (params.workspaceId ? "Open workspace" : "Open agent"),
      Component: createJumpScreen(pendingJump),
    }),
    client.addSidebarFooterItem({
      id: "alerts",
      title: "Alerts",
      Component: createSidebarItem({ runtime, mounted, openSettings: () => client.openSettings(SETTINGS_SCREEN_ID) }),
    }),
    ...addAlertCommands({ client, runtime, mounted }),
  ];
  return () => {
    for (const remove of removers) void remove();
    runtime.dispose();
    clearToastCards();
  };
}
