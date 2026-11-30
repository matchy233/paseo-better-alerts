import type { PluginScreenProps } from "@getpaseo/plugin/client";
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

export function createJumpScreen(pending: PendingJump): ComponentType<PluginScreenProps> {
  return function JumpScreen({ params, navigation, theme, layout }: PluginScreenProps) {
    const hostId = params.hostId ?? "";
    const agentId = params.agentId ?? "";
    const open = (target: { hostId: string; agentId: string }) =>
      navigation?.openAgent({ agentId: target.agentId, serverId: target.hostId, focusHost: true });

    useEffect(() => {
      const target = takePendingJump(pending);
      if (target?.type === "agent") open(target);
    }, []);

    return (
      <View style={{ flex: 1, padding: layout.compact ? 16 : 24, backgroundColor: theme.colors.surface0 }}>
        <SettingsSection title="Open agent">
          <SettingsCard>
            <SettingsAction
              label={`Agent ${agentId}`}
              hint="Raised by Better alerts"
              actionLabel="Open agent"
              disabled={!navigation || !agentId}
              onPress={() => open({ hostId, agentId })}
            />
          </SettingsCard>
        </SettingsSection>
      </View>
    );
  };
}
