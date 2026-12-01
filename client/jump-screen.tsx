import type { PluginScreenParams, PluginScreenProps } from "@getpaseo/plugin/client";
import { SettingsAction, SettingsCard, SettingsSection } from "@getpaseo/plugin/client/ui";
import { useEffect, type ComponentType } from "react";
import { View } from "react-native";
import type { AlertTarget } from "../shared/alerts";
import { AgentIdSchema, HostIdSchema, WorkspaceIdSchema } from "../shared/ids";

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
  const hostId = HostIdSchema.safeParse(params.hostId);
  if (params.workspaceId) {
    const workspaceId = WorkspaceIdSchema.safeParse(params.workspaceId);
    return {
      title: "Open workspace",
      label: `Workspace ${params.workspaceId}`,
      target: hostId.success && workspaceId.success
        ? { type: "workspace", hostId: hostId.data, workspaceId: workspaceId.data }
        : null,
    };
  }
  const agentId = AgentIdSchema.safeParse(params.agentId ?? "");
  return {
    title: "Open agent",
    label: `Agent ${params.agentId ?? ""}`,
    target: hostId.success && agentId.success
      ? { type: "agent", hostId: hostId.data, agentId: agentId.data, workspaceId: null }
      : null,
  };
}

type Navigation = NonNullable<PluginScreenProps["navigation"]>;

export function openJumpTarget(navigation: Navigation, target: AlertTarget): void {
  if (target.type === "workspace") {
    navigation.openWorkspace({ workspaceId: target.workspaceId, serverId: target.hostId });
  } else {
    navigation.openAgent({ agentId: target.agentId, serverId: target.hostId });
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
