import type { PluginClientContext } from "@getpaseo/plugin/client";
import type { AlertsRuntime } from "../shared/runtime";
import { SETTINGS_SCREEN_ID } from "../shared/settings";
import { toggleMuted } from "../shared/settings-sync";
import { actingCopy, type AlertsWindow, type WindowPeer } from "./window";
import { TEST_FAILURE_TEXT } from "./settings-screen";

export function addAlertCommands(input: {
  client: PluginClientContext;
  runtime: AlertsRuntime;
  shared: AlertsWindow;
  self: WindowPeer;
}) {
  const { client, runtime, shared, self } = input;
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
        else shared.toast?.error(TEST_FAILURE_TEXT[outcome.reason]);
      },
    }),
    client.addCommandCenterItem({
      id: "toggle-mute-alerts",
      title: "Toggle mute alerts",
      icon: "BellOff",
      context: "global",
      async onSelect() {
        const muted = await toggleMuted(actingCopy(shared, self).settings);
        if (muted === null) shared.toast?.error("Alerts mute could not be changed.");
        else shared.toast?.show(muted ? "Alerts muted." : "Alerts unmuted.");
      },
    }),
  ];
}
