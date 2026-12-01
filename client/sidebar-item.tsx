import { useHosts, useSettings, type PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, type ComponentType } from "react";
import type { AlertThemeColors } from "../shared/alerts";
import { HostIdSchema } from "../shared/ids";
import { alertSettings } from "../shared/settings";
import { publishHosts, type AlertsWindow } from "./window";

function usePublishedWindowState(shared: AlertsWindow, theme: AlertThemeColors) {
  const toast = useToast();
  const hosts = useHosts();
  useEffect(() => {
    shared.theme = theme;
    shared.toast = toast;
  }, [shared, theme, toast]);
  useEffect(() => {
    publishHosts(
      shared,
      hosts.map(({ serverId, label, status }) => ({ hostId: HostIdSchema.parse(serverId), label, status })),
    );
  }, [shared, hosts]);
}

export function createSidebarItem(input: { shared: AlertsWindow; openSettings(): void }): ComponentType<PluginSidebarItemProps> {
  const { shared, openSettings } = input;
  return function AlertsSidebarItem({ theme }: PluginSidebarItemProps) {
    const settings = useSettings(alertSettings);
    const muted = settings.status === "ready" && settings.values.muted;
    usePublishedWindowState(shared, theme.colors);
    return <SidebarRow icon={muted ? "BellOff" : "Bell"} label="Alerts" onPress={openSettings} />;
  };
}
