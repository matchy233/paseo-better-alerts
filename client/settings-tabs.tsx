import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Pressable, Text, View } from "react-native";

export interface SettingsTab<Id extends string> {
  id: Id;
  title: string;
  icon: string;
}

export function SettingsTabBar<Id extends string>(props: {
  tabs: readonly SettingsTab<Id>[];
  current: Id;
  onSelect(id: Id): void;
  theme: PluginSurfaceProps["theme"];
  layout: PluginSurfaceProps["layout"];
}) {
  const { tabs, current, onSelect, theme, layout } = props;
  const { colors } = theme;
  return (
    <View
      accessibilityRole="tablist"
      style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginBottom: 32 }}
    >
      {tabs.map(({ id, title, icon }) => {
        const active = id === current;
        return (
          <Pressable
            key={id}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            accessibilityLabel={title}
            onPress={() => onSelect(id)}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              paddingHorizontal: 12,
              paddingVertical: layout.compact ? 10 : 7,
              borderRadius: 8,
              borderWidth: 1,
              borderColor: active ? colors.accent : colors.border,
              backgroundColor: active ? colors.accent : colors.surface1,
            }}
          >
            <Icon name={icon} size={14} color={active ? colors.accentForeground : colors.foregroundMuted} />
            <Text
              style={{
                color: active ? colors.accentForeground : colors.foreground,
                fontSize: 13,
                fontWeight: active ? "500" : "400",
              }}
            >
              {title}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
