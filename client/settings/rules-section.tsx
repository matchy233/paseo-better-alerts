import { usePaseo } from "@getpaseo/plugin/client";
import {
  Loading,
  SettingsAction,
  SettingsCard,
  SettingsInput,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
  type SettingsInputHandle,
} from "@getpaseo/plugin/client/ui";
import { Fragment, useEffect, useRef, useState } from "react";
import type { SystemSound } from "../../shared/contracts";
import type { AlertKind, AlertRule, AlertSettings } from "../../shared/settings";
import { KIND_LABEL } from "../labels";
import {
  byName, providerLabel, replaceRule, ruleHint, ruleTargets, withBehavior, withSounds, type Behavior, type RuleTarget,
} from "./rule-model";
import { chosenPath, soundChoice } from "./system-sounds";

export type RuleKind = "provider" | "project";
type RulesKey = "providerRules" | "projectRules";
type Targets = { status: "loading" } | { status: "error"; error: string } | { status: "ready"; targets: RuleTarget[] };

const RULES_KEY: Record<RuleKind, RulesKey> = { provider: "providerRules", project: "projectRules" };
const AGENT_KINDS: readonly AlertKind[] = ["needsInput", "question", "planReady", "error", "completion"];
const ALL_KINDS: readonly AlertKind[] = [...AGENT_KINDS, "terminalNeedsInput", "terminalFinished"];
const RULE_KINDS: Record<RuleKind, readonly AlertKind[]> = { provider: AGENT_KINDS, project: ALL_KINDS };

const BEHAVIOR_OPTIONS: { label: string; value: Behavior }[] = [
  { label: "Use defaults", value: "default" },
  { label: "Custom sounds", value: "custom" },
  { label: "Cards only, no sound", value: "silent" },
  { label: "No alerts", value: "off" },
];

const SECTION_TEXT: Record<RuleKind, { title: string; intro: string; loading: string }> = {
  provider: {
    title: "Providers",
    intro:
      "Give one agent provider its own sounds, keep its cards without sound, or turn its alerts off. Events you leave empty use the event's sound. A project rule comes first.",
    loading: "Loading providers",
  },
  project: {
    title: "Projects",
    intro:
      "Rules for projects on the plugin host. They cover every workspace and worktree of the project, terminals included, and come before provider rules.",
    loading: "Loading projects",
  },
};

function useTargets(kind: RuleKind): Targets {
  const paseo = usePaseo();
  const [targets, setTargets] = useState<Targets>({ status: "loading" });
  useEffect(() => {
    let active = true;
    const load = async (): Promise<RuleTarget[]> => {
      if (kind === "provider") {
        const { providers } = await paseo.providers.listAvailable();
        return providers.map(({ provider, available }) => ({
          id: provider,
          name: providerLabel(provider),
          detail: available ? "" : "Not installed on the plugin host",
        }));
      }
      const { projects } = await paseo.projects.list();
      return projects.map((project) => ({
        id: project.projectId,
        name: project.projectCustomName || project.projectDisplayName,
        detail: project.projectRootPath,
      }));
    };
    load().then(
      (list) => active && setTargets({ status: "ready", targets: list.sort(byName) }),
      (error: unknown) => active && setTargets({ status: "error", error: error instanceof Error ? error.message : String(error) }),
    );
    return () => { active = false; };
  }, [paseo, kind]);
  return targets;
}

function RuleCard(props: {
  target: RuleTarget;
  kinds: readonly AlertKind[];
  rule: AlertRule | undefined;
  error: string | null;
  sounds: readonly SystemSound[];
  onChange(rule: AlertRule | null): void;
}) {
  const { target, kinds, rule, error, sounds, onChange } = props;
  const inputs = useRef<Partial<Record<AlertKind, SettingsInputHandle | null>>>({});
  const behavior: Behavior = rule?.mode ?? "default";
  const saved = (kind: AlertKind) => rule?.soundPaths[kind] ?? "";
  const saveSounds = () =>
    onChange(withSounds(target, kinds, (kind) => inputs.current[kind]?.getText() ?? saved(kind)));
  const pickSound = (picked: AlertKind, path: string) =>
    onChange(withSounds(target, kinds, (kind) => (kind === picked ? path : saved(kind))));

  return (
    <SettingsCard>
      <SettingsSelect
        label={target.name}
        hint={ruleHint(target, rule)}
        value={behavior}
        options={BEHAVIOR_OPTIONS}
        error={error}
        onValueChange={(next) => onChange(withBehavior(target, rule, next))}
      />
      {behavior === "custom" && (
        <>
          {kinds.map((kind) => {
            const choice = soundChoice(sounds, saved(kind), "Event sound");
            return (
              <Fragment key={kind}>
                {sounds.length > 0 && (
                  <SettingsSelect
                    label={KIND_LABEL[kind]}
                    value={choice.value}
                    options={choice.options}
                    onValueChange={(value) => {
                      const path = chosenPath(value);
                      if (path !== null) pickSound(kind, path);
                    }}
                  />
                )}
                <SettingsInput
                  key={`${kind}:${saved(kind)}`}
                  ref={(handle) => { inputs.current[kind] = handle; }}
                  label={sounds.length > 0 ? `${KIND_LABEL[kind]} file` : KIND_LABEL[kind]}
                  placeholder="Event sound"
                  initialValue={saved(kind)}
                  onChangeText={() => {}}
                />
              </Fragment>
            );
          })}
          <SettingsAction
            label="Use these sound files"
            hint="Absolute paths to .wav, .mp3, or .aiff files on the plugin host. Leave a box empty to use the event's sound."
            actionLabel="Save"
            onPress={saveSounds}
          />
        </>
      )}
    </SettingsCard>
  );
}

export function RulesSection(props: {
  kind: RuleKind;
  values: AlertSettings;
  error: string | null;
  sounds: readonly SystemSound[];
  save(rulesKey: RulesKey, rules: AlertSettings[RulesKey]): void;
}) {
  const { kind, values, error, sounds, save } = props;
  const rulesKey = RULES_KEY[kind];
  const rules = values[rulesKey];
  const targets = useTargets(kind);
  const [changed, setChanged] = useState<string | null>(null);
  const text = SECTION_TEXT[kind];

  const items = ruleTargets(targets.status === "ready" ? targets.targets : null, rules);
  const change = (id: string, rule: AlertRule | null) => {
    setChanged(id);
    save(rulesKey, replaceRule(rules, id, rule));
  };

  return (
    <SettingsSection title={text.title}>
      <SettingsCard>
        <SettingsRow label={text.intro} />
        {values.soundSource === "notification-sounds" && (
          <SettingsRow
            label="Sound source is set to Notification sounds"
            hint="Agent event sound overrides follow Notification sounds' rules. Cards only, no sound and No alerts rules here still apply, and terminal sound overrides in project rules still apply."
          />
        )}
        {targets.status === "loading" && (
          <SettingsRow label={text.loading}>
            <Loading />
          </SettingsRow>
        )}
        {targets.status === "error" && <SettingsRow label={`Could not load the list: ${targets.error}`} />}
      </SettingsCard>
      {items.map((target) => (
        <RuleCard
          sounds={sounds}
          key={target.id}
          target={target}
          kinds={RULE_KINDS[kind]}
          rule={rules[target.id]}
          error={changed === target.id ? error : null}
          onChange={(rule) => change(target.id, rule)}
        />
      ))}
    </SettingsSection>
  );
}
