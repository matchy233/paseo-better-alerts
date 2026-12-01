import { useSettings, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import {
  Loading,
  SettingsAction,
  SettingsCard,
  SettingsInput,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
  type SettingsInputHandle,
} from "@getpaseo/plugin/client/ui";
import { useRef, useState, useSyncExternalStore, type ComponentType, type ReactNode } from "react";
import { View } from "react-native";
import type { SoundError } from "../shared/contracts";
import type { AlertsRuntime, SoundOutcome, TestOutcome } from "./runtime/runtime";
import { RulesSection, type RuleKind } from "./rules-section";
import { SettingsTabBar, type SettingsTab } from "./settings-tabs";
import type { SettingsRole } from "./window";
import {
  ALERT_KINDS,
  AUTO_DISMISS_SECONDS_OPTIONS,
  MAX_STACKED_CARDS_OPTIONS,
  alertSettings,
  type AlertKind,
  type AlertMode,
  type AlertSettings,
  type FloatingCorner,
} from "../shared/settings";

type RowKey = keyof AlertSettings | `${AlertKind}.enabled` | `${AlertKind}.soundPath`;
type Update = (row: RowKey, change: Partial<AlertSettings>) => void;
type ErrorFor = (row: RowKey) => string | null;

const MODE_OPTIONS: { label: string; value: AlertMode }[] = [
  { label: "Off", value: "off" },
  { label: "Sound only", value: "sound" },
  { label: "Visual only", value: "visual" },
  { label: "Visual + sound", value: "visual-and-sound" },
];
const CORNER_OPTIONS: { label: string; value: FloatingCorner }[] = [
  { label: "Bottom right", value: "bottom-right" },
  { label: "Top right", value: "top-right" },
];
const SECONDS_OPTIONS = AUTO_DISMISS_SECONDS_OPTIONS.map((seconds) => ({
  label: `${seconds} seconds`,
  value: String(seconds),
}));
const CARD_COUNT_OPTIONS = MAX_STACKED_CARDS_OPTIONS.map((count) => ({ label: String(count), value: String(count) }));

const KIND_LABEL: Record<AlertKind, string> = {
  needsInput: "Agent needs permission",
  error: "Agent errored",
  completion: "Agent finished",
  terminalNeedsInput: "Terminal needs input",
  terminalFinished: "Terminal finished",
};

const KIND_HINT: Record<AlertKind, string> = {
  needsInput: "Approvals, plans, and questions",
  error: "When an agent stops with an error",
  completion: "When an agent completes a turn",
  terminalNeedsInput: "When a terminal command is waiting for input",
  terminalFinished: "When a terminal command finishes",
};

const PASEO_NOTIFICATIONS_TIP =
  "Paseo's own notifications are separate. To avoid duplicates on this device, open Paseo's Settings > Notifications and turn off Agent needs permission, Agent errored, Agent finished, Terminal needs input and Terminal finished, or turn off Enable notifications. Those switches are saved per device. Better alerts does nothing in the iOS and Android apps, so leave them on in the phone: it keeps Paseo's own notifications.";

const SOUND_ERROR_TEXT: Record<SoundError, string> = {
  "not-absolute": "the path must be absolute",
  "unsupported-type": "only .wav and .mp3 files are supported",
  "not-found": "the file was not found",
  "not-a-file": "the path is not a file",
  "too-large": "the file is larger than 1 MB",
  "invalid-audio": "the file is not valid audio",
  "read-failed": "the file could not be read",
};

export const TEST_FAILURE_TEXT: Record<Exclude<TestOutcome, { ok: true }>["reason"], string> = {
  "not-desktop": "Floating cards need Paseo Desktop on Windows.",
  "unsupported-platform": "Floating cards need Paseo Desktop on Windows.",
  "no-theme": "The theme is not known yet. Keep the Alerts row visible in the sidebar.",
  "no-toast-surface": "No toast surface is available in this app.",
  "helper-failed": "The floating card helper could not start.",
  "no-window": "The Paseo window could not be found.",
  "no-click-stream": "Card clicks could not be connected.",
  "invalid-theme": "The theme colours could not be used for a card.",
};

function describeSound(outcome: SoundOutcome): string {
  const fileNote = outcome.fileError ? `The custom sound was skipped: ${SOUND_ERROR_TEXT[outcome.fileError]}.` : "";
  const played = {
    custom: "Played the custom sound.",
    builtin: "Played the built-in chime.",
    none: "No sound played.",
  }[outcome.played];
  const playerNote = outcome.playerError ? `Player error: ${outcome.playerError}` : "";
  return [played, fileNote, playerNote].filter(Boolean).join(" ");
}

function describeTest(outcome: TestOutcome): string {
  return outcome.ok ? "Shown." : TEST_FAILURE_TEXT[outcome.reason];
}

function EventCard(props: {
  kind: AlertKind;
  values: AlertSettings;
  update: Update;
  errorFor: ErrorFor;
  runtime: AlertsRuntime;
}) {
  const { kind, values, update, errorFor, runtime } = props;
  const event = values.events[kind];
  const input = useRef<SettingsInputHandle>(null);
  const [result, setResult] = useState("");
  const setEvent = (row: RowKey, change: Partial<AlertSettings["events"][AlertKind]>) =>
    update(row, { events: { ...values.events, [kind]: { ...event, ...change } } });
  const currentPath = () => input.current?.getText().trim() ?? event.soundPath;

  return (
    <SettingsCard>
      <SettingsSwitch
        label={KIND_LABEL[kind]}
        hint={KIND_HINT[kind]}
        value={event.enabled}
        error={errorFor(`${kind}.enabled`)}
        onValueChange={(enabled) => setEvent(`${kind}.enabled`, { enabled })}
      />
      <SettingsInput
        key={event.soundPath}
        ref={input}
        label="Sound file"
        hint="Absolute path to a .wav or .mp3 file, up to 1 MB. Leave empty for the built-in chime."
        placeholder="Built-in chime"
        initialValue={event.soundPath}
        onChangeText={() => {}}
      />
      <SettingsAction
        label="Use this sound file"
        error={errorFor(`${kind}.soundPath`)}
        actionLabel="Save"
        onPress={() => setEvent(`${kind}.soundPath`, { soundPath: currentPath() })}
      />
      <SettingsAction
        label="Test sound"
        hint={result || "Plays the file in the box above, or the built-in chime."}
        actionLabel="Test sound"
        onPress={() => {
          setResult("Playing…");
          void runtime.testSound(kind, currentPath()).then((outcome) => setResult(describeSound(outcome)));
        }}
      />
    </SettingsCard>
  );
}

function TestCard({ runtime }: { runtime: AlertsRuntime }) {
  const [toastResult, setToastResult] = useState("");
  const [floatingResult, setFloatingResult] = useState("");
  return (
    <SettingsSection title="Test">
      <SettingsCard>
        <SettingsAction
          label="Test in-app alert"
          hint={toastResult || "Shows a sample card inside Paseo."}
          actionLabel="Test"
          onPress={() => {
            setToastResult("Showing…");
            void runtime.testToast().then((outcome) => setToastResult(describeTest(outcome)));
          }}
        />
        <SettingsAction
          label="Test floating alert"
          hint={floatingResult || "Shows a sample floating card on the desktop."}
          actionLabel="Test"
          onPress={() => {
            setFloatingResult("Showing…");
            void runtime.testFloating().then((outcome) => setFloatingResult(describeTest(outcome)));
          }}
        />
      </SettingsCard>
    </SettingsSection>
  );
}

type TabId = "general" | "events" | "providers" | "projects";

const TABS: readonly SettingsTab<TabId>[] = [
  { id: "general", title: "General", icon: "BellRing" },
  { id: "events", title: "Events", icon: "Volume2" },
  { id: "providers", title: "Providers", icon: "Bot" },
  { id: "projects", title: "Projects", icon: "FolderGit2" },
];

interface TabProps {
  values: AlertSettings;
  update: Update;
  errorFor: ErrorFor;
  runtime: AlertsRuntime;
}

function GeneralTab(props: TabProps) {
  const { values, update, errorFor, runtime } = props;
  const seconds = (value: string) => AUTO_DISMISS_SECONDS_OPTIONS.find((option) => String(option) === value);
  const count = (value: string) => MAX_STACKED_CARDS_OPTIONS.find((option) => String(option) === value);
  return (
    <>
      <SettingsSection title="Alerts">
        <SettingsCard>
          <SettingsSelect
            label="Alert style"
            value={values.mode}
            options={MODE_OPTIONS}
            error={errorFor("mode")}
            onValueChange={(mode) => update("mode", { mode })}
          />
          <SettingsSwitch
            label="Mute alerts"
            hint="Silences every alert until you turn this off."
            value={values.muted}
            error={errorFor("muted")}
            onValueChange={(muted) => update("muted", { muted })}
          />
          <SettingsSwitch
            label="Skip alerts for the agent I am viewing (this host only)"
            value={values.suppressWhenAgentFocused}
            error={errorFor("suppressWhenAgentFocused")}
            onValueChange={(suppressWhenAgentFocused) =>
              update("suppressWhenAgentFocused", { suppressWhenAgentFocused })
            }
          />
          <SettingsSwitch
            label="Alert for subagents"
            hint="Agents started by other agents."
            value={values.includeSubagents}
            error={errorFor("includeSubagents")}
            onValueChange={(includeSubagents) => update("includeSubagents", { includeSubagents })}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Floating cards">
        <SettingsCard>
          <SettingsSwitch
            label="Show floating cards"
            hint="Cards need Paseo Desktop on Windows and appear while the Paseo window is not focused."
            value={values.floatingEnabled}
            error={errorFor("floatingEnabled")}
            onValueChange={(floatingEnabled) => update("floatingEnabled", { floatingEnabled })}
          />
          <SettingsSelect
            label="Corner"
            hint="Corner, duration and count also apply to in-app alerts."
            value={values.floatingCorner}
            options={CORNER_OPTIONS}
            error={errorFor("floatingCorner")}
            onValueChange={(floatingCorner) => update("floatingCorner", { floatingCorner })}
          />
          <SettingsSelect
            label="Dismiss after"
            value={String(values.autoDismissSeconds)}
            options={SECONDS_OPTIONS}
            error={errorFor("autoDismissSeconds")}
            onValueChange={(value) => {
              const autoDismissSeconds = seconds(value);
              if (autoDismissSeconds) update("autoDismissSeconds", { autoDismissSeconds });
            }}
          />
          <SettingsSelect
            label="Most cards at once"
            value={String(values.maxStackedCards)}
            options={CARD_COUNT_OPTIONS}
            error={errorFor("maxStackedCards")}
            onValueChange={(value) => {
              const maxStackedCards = count(value);
              if (maxStackedCards) update("maxStackedCards", { maxStackedCards });
            }}
          />
        </SettingsCard>
      </SettingsSection>

      <TestCard runtime={runtime} />

      <SettingsSection title="Tips">
        <SettingsCard>
          <SettingsRow
            label="Paseo notifications"
            hint={PASEO_NOTIFICATIONS_TIP}
          />
          <SettingsRow
            label="Keep the Alerts row visible"
            hint="Alerts stop when the Alerts row is hidden from the sidebar."
          />
        </SettingsCard>
      </SettingsSection>
    </>
  );
}

function EventsTab({ values, update, errorFor, runtime }: TabProps) {
  return (
    <SettingsSection title="Events">
      {ALERT_KINDS.map((kind) => (
        <EventCard key={kind} kind={kind} values={values} update={update} errorFor={errorFor} runtime={runtime} />
      ))}
    </SettingsSection>
  );
}

function RulesTab({ kind, values, update, errorFor }: TabProps & { kind: RuleKind }) {
  return (
    <RulesSection
      kind={kind}
      values={values}
      error={errorFor(kind === "provider" ? "providerRules" : "projectRules")}
      save={(key, rules) => update(key, { [key]: rules })}
    />
  );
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
    const [errorRow, setErrorRow] = useState(null as RowKey | null);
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
      void settings.save({ ...values, ...change }, revision).then((saved) => setErrorRow(saved ? null : row));
    };
    return (
      <>
        <SettingsTabBar<TabId> tabs={TABS} current={tab} onSelect={setTab} theme={theme} layout={layout} />
        <TabContent tab={tab} values={values} update={update} errorFor={errorFor} runtime={runtime} />
      </>
    );
  };
}
