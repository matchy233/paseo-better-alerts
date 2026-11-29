import { settingsRpc } from "@getpaseo/plugin";
import type { PluginClientContext, PluginGlobalCommandContext } from "@getpaseo/plugin/client";
import type { AlertsRuntime } from "../shared/runtime";
import { AlertSettingsSchema, SETTINGS_ID, SETTINGS_SCREEN_ID } from "../shared/settings";
import type { MountedState } from "./effects";
import { TEST_FAILURE_TEXT } from "./settings-screen";

async function toggleMute(rpc: PluginGlobalCommandContext["rpc"]) {
  const settings = settingsRpc(SETTINGS_ID);
  const current = await rpc(settings.read, {});
  if (current.status !== "ready") return null;
  const parsed = AlertSettingsSchema.safeParse(current.values);
  if (!parsed.success) return null;
  const muted = !parsed.data.muted;
  const written = await rpc(settings.write, { revision: current.revision, values: { ...parsed.data, muted } });
  return written.status === "saved" ? muted : null;
}

export function addAlertCommands(input: { client: PluginClientContext; runtime: AlertsRuntime; mounted: MountedState }) {
  const { client, runtime, mounted } = input;
  return [
    client.addCommandCenterItem({
      id: "test-floating-alert",
      title: "Test floating alert",
      icon: "Bell",
      context: "global",
      async onSelect() {
        const outcome = await runtime.testFloating();
        if (outcome.ok) return;
        if (outcome.reason === "no-theme") client.openSettings(SETTINGS_SCREEN_ID);
        else mounted.toast?.error(TEST_FAILURE_TEXT[outcome.reason]);
      },
    }),
    client.addCommandCenterItem({
      id: "toggle-mute-alerts",
      title: "Toggle mute alerts",
      icon: "BellOff",
      context: "global",
      async onSelect({ rpc }) {
        const muted = await toggleMute(rpc).catch(() => null);
        if (muted === null) mounted.toast?.error("Alerts mute could not be changed.");
        else mounted.toast?.show(muted ? "Alerts muted." : "Alerts unmuted.");
      },
    }),
  ];
}
