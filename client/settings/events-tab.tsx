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
import { useRef, useState } from "react";
import type { SoundError, SystemSound } from "../../shared/contracts";
import { ALERT_KINDS, type AlertKind, type AlertSettings } from "../../shared/settings";
import { KIND_LABEL } from "../labels";
import type { AlertsRuntime, SoundOutcome, TestOutcome } from "../runtime/runtime";
import type { ErrorFor, RowKey, TabProps, Update } from "./screen";
import { chosenPath, soundChoice, useAvailableSounds } from "./system-sounds";
import { TEST_FAILURE_TEXT } from "./text";

const KIND_HINT: Record<AlertKind, string> = {
  needsInput: "When an agent needs tool or mode approval",
  question: "When an agent asks a clarifying question",
  planReady: "When an agent presents a plan for review",
  error: "When an agent stops with an error",
  completion: "When an agent completes a turn",
  terminalNeedsInput: "When a terminal command is waiting for input",
  terminalFinished: "When a terminal command finishes",
};

const SOUND_ERROR_TEXT: Record<SoundError, string> = {
  "not-absolute": "the path must be absolute",
  "unsupported-type": "only .wav, .mp3, and .aiff files are supported",
  "not-found": "the file was not found",
  "not-a-file": "the path is not a file",
  "too-large": "the file is too large",
  "invalid-audio": "the file is not valid audio",
  "read-failed": "the file could not be read",
};

function describeSound(outcome: SoundOutcome): string {
  if (outcome.silencedBySource) return "Silenced by Notification sounds settings.";
  const fileNote = outcome.fileError ? `The custom sound was skipped: ${SOUND_ERROR_TEXT[outcome.fileError]}.` : "";
  const played = {
    custom: "Played the custom sound.",
    builtin: "Played the built-in chime.",
    "notification-sounds": "Played from Notification sounds.",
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
  sounds: readonly SystemSound[];
}) {
  const { kind, values, update, errorFor, runtime, sounds } = props;
  const event = values.events[kind];
  const input = useRef<SettingsInputHandle>(null);
  const [result, setResult] = useState("");
  const setEvent = (row: RowKey, change: Partial<AlertSettings["events"][AlertKind]>) =>
    update(row, { events: { ...values.events, [kind]: { ...event, ...change } } });
  const currentPath = () => input.current?.getText().trim() ?? event.soundPath;
  const choice = soundChoice(sounds, event.soundPath, "Built-in chime");

  return (
    <SettingsCard>
      <SettingsSwitch
        label={KIND_LABEL[kind]}
        hint={KIND_HINT[kind]}
        value={event.enabled}
        error={errorFor(`${kind}.enabled`)}
        onValueChange={(enabled) => setEvent(`${kind}.enabled`, { enabled })}
      />
      {sounds.length > 0 && (
        <SettingsSelect
          label="Sound"
          hint="A system sound, Notification sounds entry, or the built-in chime. Pick a file below for anything else."
          value={choice.value}
          options={choice.options}
          error={errorFor(`${kind}.soundPath`)}
          onValueChange={(value) => {
            const path = chosenPath(value);
            if (path !== null) setEvent(`${kind}.soundPath`, { soundPath: path });
          }}
        />
      )}
      <SettingsInput
        key={event.soundPath}
        ref={input}
        label="Sound file"
        hint="Absolute path to a .wav, .mp3, or .aiff file, up to 1 MB. Leave empty for the built-in chime."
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
        hint={
          result ||
          (values.soundSource === "notification-sounds" && !kind.startsWith("terminal")
            ? "Tests the sound resolved from Notification sounds for this event."
            : "Plays the file in the box above, or the built-in chime.")
        }
        actionLabel="Test sound"
        onPress={() => {
          setResult("Playing…");
          void runtime
            .testEventSound(kind, currentPath(), values.soundSource)
            .then((outcome) => setResult(describeSound(outcome)));
        }}
      />
    </SettingsCard>
  );
}

export function TestCard({ runtime }: { runtime: AlertsRuntime }) {
  const [toastResult, setToastResult] = useState("");
  const [floatingResult, setFloatingResult] = useState("");
  const [systemResult, setSystemResult] = useState("");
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
        <SettingsAction
          label="Test system notification"
          hint={systemResult || "Shows a silent OS notification in the system notification center."}
          actionLabel="Test"
          onPress={() => {
            setSystemResult("Showing…");
            void runtime.testSystemNotification().then((outcome) => setSystemResult(describeTest(outcome)));
          }}
        />
      </SettingsCard>
    </SettingsSection>
  );
}

export function EventsTab({ values, update, errorFor, runtime }: TabProps) {
  const sounds = useAvailableSounds(runtime);
  return (
    <SettingsSection title="Events">
      {values.soundSource === "notification-sounds" && (
        <SettingsCard>
          <SettingsRow
            label="Agent events follow Notification sounds"
            hint="Sound source is set to Notification sounds on General. Agent events use Notification sounds' mappings, provider/project rules, and volume; terminal events still use the sounds below."
          />
        </SettingsCard>
      )}
      {ALERT_KINDS.map((kind) => (
        <EventCard key={kind} kind={kind} values={values} update={update} errorFor={errorFor} runtime={runtime} sounds={sounds} />
      ))}
    </SettingsSection>
  );
}
