import { useHosts, useSettings, type PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, type ComponentType } from "react";
import type { AlertsRuntime } from "../shared/runtime";
import { alertSettings } from "../shared/settings";
import type { MountedState } from "./effects";

export function useMountedState(mounted: MountedState, props: { theme: MountedState["theme"]; hostId: string }) {
  const toast = useToast();
  const { theme, hostId } = props;
  useEffect(() => {
    mounted.theme = theme;
    mounted.hostId = hostId;
    mounted.toast = toast;
  }, [mounted, theme, hostId, toast]);
}

export function createSidebarItem(input: {
  runtime: AlertsRuntime;
  mounted: MountedState;
  openSettings(): void;
}): ComponentType<PluginSidebarItemProps> {
  const { runtime, mounted, openSettings } = input;
  return function AlertsSidebarItem({ theme, host }: PluginSidebarItemProps) {
    const hosts = useHosts();
    const settings = useSettings(alertSettings);
    const muted = settings.status === "ready" && settings.values.muted;
    useMountedState(mounted, { theme: theme.colors, hostId: host.id });
    useEffect(() => {
      runtime.setHosts(hosts);
    }, [hosts]);
    return <SidebarRow icon={muted ? "BellOff" : "Bell"} label="Alerts" onPress={openSettings} />;
  };
}
