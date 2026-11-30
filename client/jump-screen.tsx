import type { PluginScreenParams, PluginScreenProps } from "@getpaseo/plugin/client";
import { SettingsAction, SettingsCard, SettingsSection } from "@getpaseo/plugin/client/ui";
import { useEffect, type ComponentType } from "react";
import { View } from "react-native";
import type { AlertTarget } from "../shared/alerts";

export interface PendingJump {
  target: AlertTarget | null;
}

export function takePendingJump(pending: PendingJump): AlertTarget | null {
  const { target } = pending;
  pending.target = null;
  return target;
}

export interface JumpFallback {
  title: string;
  label: string;
  target: AlertTarget | null;
}

export function jumpFallback(params: PluginScreenParams): JumpFallback {
  const { hostId } = params;
  if (params.workspaceId) {
    return {
      title: "Open workspace",
      label: `Workspace ${params.workspaceId}`,
      target: hostId ? { type: "workspace", hostId, workspaceId: params.workspaceId } : null,
    };
  }
  const agentId = params.agentId ?? "";
  return {
    title: "Open agent",
    label: `Agent ${agentId}`,
    target: hostId && agentId ? { type: "agent", hostId, agentId, workspaceId: null } : null,
  };
}

type Navigation = NonNullable<PluginScreenProps["navigation"]>;

export function openJumpTarget(navigation: Navigation, target: AlertTarget): void {
  if (target.type === "workspace") {
    navigation.openWorkspace({ workspaceId: target.workspaceId, serverId: target.hostId, focusHost: true });
  } else {
    navigation.openAgent({ agentId: target.agentId, serverId: target.hostId, focusHost: true });
  }
}

export function createJumpScreen(pending: PendingJump): ComponentType<PluginScreenProps> {
  return function JumpScreen({ params, navigation, theme, layout }: PluginScreenProps) {
    const fallback = jumpFallback(params);
    const open = (target: AlertTarget) => {
      if (navigation) openJumpTarget(navigation, target);
    };

    useEffect(() => {
      const target = takePendingJump(pending);
      if (target) open(target);
    }, [params.hostId, params.agentId, params.workspaceId]);

    return (
      <View style={{ flex: 1, padding: layout.compact ? 16 : 24, backgroundColor: theme.colors.surface0 }}>
        <SettingsSection title={fallback.title}>
          <SettingsCard>
            <SettingsAction
              label={fallback.label}
              hint="Raised by Better alerts"
              actionLabel={fallback.title}
              disabled={!navigation || !fallback.target}
              onPress={() => {
                if (fallback.target) open(fallback.target);
              }}
            />
          </SettingsCard>
        </SettingsSection>
      </View>
    );
  };
}
