import {
  SettingsAction,
  SettingsCard,
  SettingsInput,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
  type SettingsInputHandle,
} from "@getpaseo/plugin/client/ui";
import { useRef } from "react";
import type { NotificationSoundsInfo } from "../../shared/contracts";
import {
  AUTO_DISMISS_SECONDS_OPTIONS, IDLE_TIMEOUT_MINUTES_OPTIONS, MAX_STACKED_CARDS_OPTIONS, type AlertMode,
  type BackgroundSurface, type FloatingCorner, type SoundSource,
} from "../../shared/settings";
import { isWeb } from "../web";
import { TestCard } from "./events-tab";
import type { TabProps } from "./screen";
import { useNotificationSoundsInfo } from "./system-sounds";

const MODE_OPTIONS: { label: string; value: AlertMode }[] = [
  { label: "Off", value: "off" },
  { label: "Sound only", value: "sound" },
  { label: "Visual only", value: "visual" },
  { label: "Visual + sound", value: "visual-and-sound" },
];
const SOUND_SOURCE_OPTIONS: { label: string; value: SoundSource }[] = [
  { label: "Better alerts", value: "better-alerts" },
  { label: "Notification sounds plugin", value: "notification-sounds" },
];

function soundSourceHint(source: SoundSource, info: NotificationSoundsInfo | null): string {
  if (source === "notification-sounds") {
    if (info && !info.available) {
      return "Notification sounds is not installed on this host yet. Better alerts falls back to its own sounds until benklingner/notification-sounds is installed.";
    }
    if (info && info.pluginEnabled && info.settingsEnabled) {
      return "Follows Notification sounds' event mappings, provider/project rules, and volume for agent events. Turn off Enable sounds in Notification sounds (or disable it) to avoid double sounds. Terminal events still use Better alerts.";
    }
    return "Follows Notification sounds' event mappings, provider/project rules, and volume for the five agent events. Terminal events still use Better alerts.";
  }
  if (info && (info.hasSounds ?? info.sounds.length > 0)) {
    return "Uses Better alerts' own Events, Providers, and Projects settings. Sounds from Notification sounds are also available in the sound pickers.";
  }
  return "Uses Better alerts' own Events, Providers, and Projects settings. Install benklingner/notification-sounds on this host to use its sound library or event mappings.";
}
const BACKGROUND_SURFACE_OPTIONS: { label: string; value: BackgroundSurface }[] = [
  { label: "Floating cards", value: "floating" },
  { label: "System notifications", value: "system" },
  { label: "In-app only", value: "in-app" },
];
const CORNER_OPTIONS: { label: string; value: FloatingCorner }[] = [
  { label: "System default", value: "system" },
  { label: "Bottom right", value: "bottom-right" },
  { label: "Top right", value: "top-right" },
];
const SECONDS_OPTIONS = AUTO_DISMISS_SECONDS_OPTIONS.map((seconds) => ({
  label: `${seconds} seconds`,
  value: String(seconds),
}));
const CARD_COUNT_OPTIONS = MAX_STACKED_CARDS_OPTIONS.map((count) => ({ label: String(count), value: String(count) }));
const IDLE_TIMEOUT_OPTIONS = IDLE_TIMEOUT_MINUTES_OPTIONS.map((minutes) => ({
  label: minutes === 0 ? "Off" : `${minutes} minutes`,
  value: String(minutes),
}));

const PASEO_NOTIFICATIONS_TIP =
  "Paseo's own notifications are separate. To avoid duplicates on this device, open Paseo's Settings > Notifications and turn off Agent needs permission, Agent errored, Agent finished, Terminal needs input and Terminal finished, or turn off Enable notifications. Those switches are saved per device. Better alerts does nothing in the iOS and Android apps, so leave them on in the phone: it keeps Paseo's own notifications.";

export function GeneralTab(props: TabProps) {
  const { values, update, errorFor, runtime } = props;
  const nsInfo = useNotificationSoundsInfo(runtime);
  const fontInput = useRef<SettingsInputHandle>(null);
  const seconds = (value: string) => AUTO_DISMISS_SECONDS_OPTIONS.find((option) => String(option) === value);
  const count = (value: string) => MAX_STACKED_CARDS_OPTIONS.find((option) => String(option) === value);
  const idleMinutes = (value: string) => IDLE_TIMEOUT_MINUTES_OPTIONS.find((option) => String(option) === value);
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
          <SettingsSelect
            label="Sound source"
            hint={soundSourceHint(values.soundSource, nsInfo)}
            value={values.soundSource}
            options={SOUND_SOURCE_OPTIONS}
            error={errorFor("soundSource")}
            onValueChange={(soundSource) => update("soundSource", { soundSource })}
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
          <SettingsSelect
            label="Pause when idle"
            hint="Pause alerts after all Paseo windows are idle so mobile push can take over. Uses system-wide activity in Paseo Desktop."
            value={String(values.idleTimeoutMinutes)}
            options={IDLE_TIMEOUT_OPTIONS}
            error={errorFor("idleTimeoutMinutes")}
            onValueChange={(value) => {
              const idleTimeoutMinutes = idleMinutes(value);
              if (idleTimeoutMinutes !== undefined) update("idleTimeoutMinutes", { idleTimeoutMinutes });
            }}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Display">
        <SettingsCard>
          <SettingsSelect
            label="When window is in background"
            hint="Floating cards need Paseo Desktop on Windows or macOS. System notifications join the OS notification queue silently while Better alerts plays your custom sounds."
            value={values.backgroundSurface}
            options={BACKGROUND_SURFACE_OPTIONS}
            error={errorFor("backgroundSurface")}
            onValueChange={(backgroundSurface) => {
              if (backgroundSurface === "system") runtime.prepareSystemNotifications();
              update("backgroundSurface", { backgroundSurface });
            }}
          />
          <SettingsSelect
            label="Corner"
            hint="System default uses top right on macOS and bottom right on Windows and Linux. Corner, duration and count apply to floating and in-app cards."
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
          <SettingsInput
            key={values.fontFamily}
            ref={fontInput}
            label="Font"
            hint="Font name or comma-separated list for alert cards. Leave empty to follow Paseo."
            placeholder="Follow Paseo"
            initialValue={values.fontFamily}
            onChangeText={() => {}}
          />
          <SettingsAction
            label="Use this font"
            error={errorFor("fontFamily")}
            actionLabel="Save"
            onPress={() => update("fontFamily", { fontFamily: fontInput.current?.getText().trim() ?? values.fontFamily })}
          />
        </SettingsCard>
      </SettingsSection>

      <TestCard runtime={runtime} />

      <SettingsSection title="Tips">
        <SettingsCard>
          <SettingsRow
            label="Paseo notifications"
            hint={
              isWeb()
                ? PASEO_NOTIFICATIONS_TIP
                : "Keep Paseo notifications on in GPUI. You can edit shared settings here. To test or receive alerts, use Paseo Desktop (Electron) or a browser."
            }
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
