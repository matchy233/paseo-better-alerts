import type { PluginClientContext } from "@getpaseo/plugin/client";
import type { AlertsRuntime } from "./runtime/runtime";
import { SETTINGS_SCREEN_ID } from "../shared/settings";
import { toggleMuted } from "./runtime/settings-sync";
import type { MountedWindow } from "./mounted-window";
import { actingCopy, peerSettings, type AlertsWindow, type WindowPeer } from "./window";
import { TEST_FAILURE_TEXT } from "./settings/text";

export function addAlertCommands(input: {
  client: PluginClientContext;
  runtime: AlertsRuntime;
  mounted: MountedWindow;
  shared: AlertsWindow;
  self: WindowPeer;
}) {
  const { client, runtime, mounted, shared, self } = input;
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
      async onSelect() {
        const muted = await toggleMuted(peerSettings(actingCopy(shared, self)));
        if (muted === null) mounted.toast?.error("Alerts mute could not be changed.");
        else mounted.toast?.show(muted ? "Alerts muted." : "Alerts unmuted.");
      },
    }),
  ];
}
