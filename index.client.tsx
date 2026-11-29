import type { PluginClientContext } from "@getpaseo/plugin/client";
import { addAlertCommands } from "./client/commands";
import { createEffects } from "./client/effects";
import { createJumpScreen } from "./client/jump-screen";
import { createSettingsScreen } from "./client/settings-screen";
import { createSidebarItem } from "./client/sidebar-item";
import { clearToastCards } from "./client/web";
import { createAlertsRuntime } from "./shared/runtime";
import { JUMP_SCREEN_ID, SETTINGS_SCREEN_ID } from "./shared/settings";

export default function contribute(client: PluginClientContext) {
  const { deps, mounted, pendingJump } = createEffects(client);
  const runtime = createAlertsRuntime(deps);
  const removers = [
    client.addSettingsScreen({
      id: SETTINGS_SCREEN_ID,
      title: "Better alerts",
      icon: "Bell",
      Component: createSettingsScreen(runtime),
    }),
    client.addScreen({ id: JUMP_SCREEN_ID, title: "Open agent", Component: createJumpScreen(pendingJump) }),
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
