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
import { useEffect, useRef, useState } from "react";
import type { AlertKind, AlertRule, AlertSettings, RuleMode } from "../shared/settings";

export type RuleKind = "provider" | "project";
type RulesKey = "providerRules" | "projectRules";
type Behavior = "default" | RuleMode;

interface RuleTarget {
  id: string;
  name: string;
  detail: string;
}

type Targets = { status: "loading" } | { status: "error"; error: string } | { status: "ready"; targets: RuleTarget[] };

const RULES_KEY: Record<RuleKind, RulesKey> = { provider: "providerRules", project: "projectRules" };
const AGENT_KINDS: readonly AlertKind[] = ["needsInput", "error", "completion"];
const ALL_KINDS: readonly AlertKind[] = [...AGENT_KINDS, "terminalNeedsInput", "terminalFinished"];
const RULE_KINDS: Record<RuleKind, readonly AlertKind[]> = { provider: AGENT_KINDS, project: ALL_KINDS };

const BEHAVIOR_OPTIONS: { label: string; value: Behavior }[] = [
  { label: "Use defaults", value: "default" },
  { label: "Custom sounds", value: "custom" },
  { label: "Cards only, no sound", value: "silent" },
  { label: "No alerts", value: "off" },
];

const PROVIDER_LABELS: Record<string, string> = {
  claude: "Claude Code",
  codex: "Codex",
  copilot: "GitHub Copilot",
  opencode: "OpenCode",
  pi: "Pi",
  omp: "Oh My Pi",
  antigravity: "Antigravity",
  muse: "Muse Code",
  cursor: "Cursor",
  gemini: "Gemini",
};

const providerLabel = (id: string) => PROVIDER_LABELS[id] ?? id.charAt(0).toUpperCase() + id.slice(1);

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
      (list) => active && setTargets({ status: "ready", targets: list.sort((a, b) => a.name.localeCompare(b.name)) }),
      (error: unknown) => active && setTargets({ status: "error", error: error instanceof Error ? error.message : String(error) }),
    );
    return () => { active = false; };
  }, [paseo, kind]);
  return targets;
}

function summarize(rule: AlertRule | undefined): string {
  if (!rule) return "Default";
  if (rule.mode === "off") return "No alerts";
  if (rule.mode === "silent") return "Cards only";
  const count = Object.values(rule.soundPaths).filter(Boolean).length;
  return count === 0 ? "Custom, no sounds set yet" : `${count} custom sound${count === 1 ? "" : "s"}`;
}

const KIND_LABEL: Record<AlertKind, string> = {
  needsInput: "Agent needs permission",
  error: "Agent errored",
  completion: "Agent finished",
  terminalNeedsInput: "Terminal needs input",
  terminalFinished: "Terminal finished",
};

function RuleCard(props: {
  target: RuleTarget;
  kinds: readonly AlertKind[];
  rule: AlertRule | undefined;
  error: string | null;
  onChange(rule: AlertRule | null): void;
}) {
  const { target, kinds, rule, error, onChange } = props;
  const inputs = useRef<Partial<Record<AlertKind, SettingsInputHandle | null>>>({});
  const behavior: Behavior = rule?.mode ?? "default";
  const hint = [target.detail, summarize(rule)].filter(Boolean).join(" · ");
  const setBehavior = (next: Behavior) =>
    onChange(next === "default" ? null : { name: target.name, mode: next, soundPaths: rule?.soundPaths ?? {} });
  const saveSounds = () => {
    const soundPaths: AlertRule["soundPaths"] = {};
    for (const kind of kinds) {
      const path = inputs.current[kind]?.getText().trim() ?? rule?.soundPaths[kind] ?? "";
      if (path) soundPaths[kind] = path;
    }
    onChange({ name: target.name, mode: "custom", soundPaths });
  };

  return (
    <SettingsCard>
      <SettingsSelect
        label={target.name}
        hint={hint}
        value={behavior}
        options={BEHAVIOR_OPTIONS}
        error={error}
        onValueChange={setBehavior}
      />
      {behavior === "custom" && (
        <>
          {kinds.map((kind) => (
            <SettingsInput
              key={`${kind}:${rule?.soundPaths[kind] ?? ""}`}
              ref={(handle) => { inputs.current[kind] = handle; }}
              label={KIND_LABEL[kind]}
              placeholder="Event sound"
              initialValue={rule?.soundPaths[kind] ?? ""}
              onChangeText={() => {}}
            />
          ))}
          <SettingsAction
            label="Use these sound files"
            hint="Absolute paths to .wav or .mp3 files on the plugin host. Leave a box empty to use the event's sound."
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
  save(rulesKey: RulesKey, rules: AlertSettings[RulesKey]): void;
}) {
  const { kind, values, error, save } = props;
  const rulesKey = RULES_KEY[kind];
  const rules = values[rulesKey];
  const targets = useTargets(kind);
  const [changed, setChanged] = useState<string | null>(null);
  const text = SECTION_TEXT[kind];

  const known = targets.status === "ready" ? targets.targets : [];
  const knownIds = new Set(known.map((target) => target.id));
  const orphans = Object.entries(rules)
    .filter(([id]) => !knownIds.has(id))
    .map(([id, rule]) => ({ id, name: rule.name || id, detail: targets.status === "ready" ? "No longer on the plugin host" : "" }));

  const change = (id: string, rule: AlertRule | null) => {
    const next = { ...rules };
    if (rule) next[id] = rule;
    else delete next[id];
    setChanged(id);
    save(rulesKey, next);
  };

  return (
    <SettingsSection title={text.title}>
      <SettingsCard>
        <SettingsRow label={text.intro} />
        {targets.status === "loading" && (
          <SettingsRow label={text.loading}>
            <Loading />
          </SettingsRow>
        )}
        {targets.status === "error" && <SettingsRow label={`Could not load the list: ${targets.error}`} />}
      </SettingsCard>
      {[...known, ...orphans].map((target) => (
        <RuleCard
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
