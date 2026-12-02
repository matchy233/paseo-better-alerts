import { useHosts, useSettings, type PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, type ComponentType } from "react";
import type { AlertThemeColors } from "../shared/alerts";
import { HostIdSchema } from "../shared/ids";
import { alertSettings } from "../shared/settings";
import type { MountedWindow } from "./mounted-window";

function usePublishedWindowState(mounted: MountedWindow, theme: AlertThemeColors) {
  const toast = useToast();
  const hosts = useHosts();
  useEffect(() => {
    mounted.theme = theme;
    mounted.toast = toast;
  }, [mounted, theme, toast]);
  useEffect(() => {
    mounted.publishHosts(
      hosts.map(({ serverId, label, status }) => ({ hostId: HostIdSchema.parse(serverId), label, status })),
    );
  }, [mounted, hosts]);
}

export function createSidebarItem(input: { mounted: MountedWindow; openSettings(): void }): ComponentType<PluginSidebarItemProps> {
  const { mounted, openSettings } = input;
  return function AlertsSidebarItem({ theme }: PluginSidebarItemProps) {
    const settings = useSettings(alertSettings);
    const muted = settings.status === "ready" && settings.values.muted;
    usePublishedWindowState(mounted, theme.colors);
    return <SidebarRow icon={muted ? "BellOff" : "Bell"} label="Alerts" onPress={openSettings} />;
  };
}
