import { useSettings, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { Loading, SettingsAction, SettingsCard, SettingsRow } from "@getpaseo/plugin/client/ui";
import { useState, useSyncExternalStore, type ComponentType, type ReactNode } from "react";
import { View } from "react-native";
import type { AlertsRuntime } from "../runtime/runtime";
import { alertSettings, stampSettings, type AlertKind, type AlertSettings, type AlertSettingsPatch } from "../../shared/settings";
import type { SettingsRole } from "../window";
import { EventsTab } from "./events-tab";
import { GeneralTab } from "./general-tab";
import { RulesTab } from "./rules-tab";
import { SettingsTabBar, type SettingsTab } from "./tab-bar";

export type RowKey = keyof Omit<AlertSettings, "updatedAt"> | `${AlertKind}.enabled` | `${AlertKind}.soundPath`;
export type Update = (row: RowKey, change: AlertSettingsPatch) => void;
export type ErrorFor = (row: RowKey) => string | null;

export type TabId = "general" | "events" | "providers" | "projects";

const TABS: readonly SettingsTab<TabId>[] = [
  { id: "general", title: "General", icon: "BellRing" },
  { id: "events", title: "Events", icon: "Volume2" },
  { id: "providers", title: "Providers", icon: "Bot" },
  { id: "projects", title: "Projects", icon: "FolderGit2" },
];

export interface TabProps {
  values: AlertSettings;
  update: Update;
  errorFor: ErrorFor;
  runtime: AlertsRuntime;
}

function TabContent(props: TabProps & { tab: TabId }) {
  switch (props.tab) {
    case "general":
      return <GeneralTab {...props} />;
    case "events":
      return <EventsTab {...props} />;
    case "providers":
      return <RulesTab {...props} kind="provider" />;
    case "projects":
      return <RulesTab {...props} kind="project" />;
    default: {
      const exhaustive: never = props.tab;
      return exhaustive;
    }
  }
}

// Paseo's SettingsSection leaves spacing[6] (24 px) below itself; a bare card does not.
function NoticeCard({ children }: { children: ReactNode }) {
  return (
    <View style={{ marginBottom: 24 }}>
      <SettingsCard>{children}</SettingsCard>
    </View>
  );
}

function FollowerNotice({ role }: { role: SettingsRole }) {
  return (
    <NoticeCard>
      <SettingsAction
        label="📨 Alerts in this window run from another host"
        hint="Better alerts is installed on more than one host. One copy sends the alerts and its settings apply everywhere, so edit them there."
        actionLabel="Open active settings"
        onPress={role.openLeaderSettings}
      />
    </NoticeCard>
  );
}

function LeaderNotice() {
  return (
    <NoticeCard>
      <SettingsRow
        label="⭐ Alerts in this window are sent from this host"
        hint="Better alerts is installed on more than one host. This copy sends the alerts, and the copies on the other hosts follow these settings."
      />
    </NoticeCard>
  );
}

export function createSettingsScreen(runtime: AlertsRuntime, role: SettingsRole): ComponentType<PluginSurfaceProps> {
  const Editor = createSettingsEditor(runtime);
  return function AlertsSettingsScreen(props: PluginSurfaceProps) {
    const standing = useSyncExternalStore(role.subscribe, role.standing);
    if (standing === "following") return <FollowerNotice role={role} />;
    return (
      <>
        {standing === "leading" && <LeaderNotice />}
        <Editor {...props} />
      </>
    );
  };
}

function createSettingsEditor(runtime: AlertsRuntime): ComponentType<PluginSurfaceProps> {
  return function AlertsSettingsEditor({ theme, layout }: PluginSurfaceProps) {
    const [tab, setTab] = useState<TabId>("general");
    const settings = useSettings(alertSettings);
    const [errorRow, setErrorRow] = useState<RowKey | null>(null);
    const errorFor: ErrorFor = (row) => (row === errorRow ? settings.saveError : null);

    if (settings.status === "loading") {
      return (
        <SettingsCard>
          <SettingsRow label="Loading settings">
            <Loading />
          </SettingsRow>
        </SettingsCard>
      );
    }
    if (settings.status === "error") {
      return (
        <SettingsCard>
          <SettingsAction
            label="Settings could not be loaded"
            hint={settings.error}
            actionLabel="Retry"
            onPress={() => void settings.reload()}
          />
        </SettingsCard>
      );
    }
    if (settings.status === "invalid") {
      return (
        <SettingsCard>
          <SettingsAction
            label="Stored settings are not valid"
            hint={settings.error}
            actionLabel="Reset to defaults"
            onPress={() => void settings.reset()}
          />
        </SettingsCard>
      );
    }

    const { values, revision } = settings;
    const update: Update = (row, change) => {
      void settings.save(stampSettings(values, change), revision).then((saved) => setErrorRow(saved ? null : row));
    };
    return (
      <>
        <SettingsTabBar<TabId> tabs={TABS} current={tab} onSelect={setTab} theme={theme} layout={layout} />
        <TabContent tab={tab} values={values} update={update} errorFor={errorFor} runtime={runtime} />
      </>
    );
  };
}
