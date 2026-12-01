import type { AlertKind, AlertRule, RuleMode } from "../../shared/settings";

export type Behavior = "default" | RuleMode;
export type Rules = Record<string, AlertRule>;

export interface RuleTarget {
  id: string;
  name: string;
  detail: string;
}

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

export const providerLabel = (id: string) => PROVIDER_LABELS[id] ?? id.charAt(0).toUpperCase() + id.slice(1);

export function summarize(rule: AlertRule | undefined): string {
  if (!rule) return "Default";
  if (rule.mode === "off") return "No alerts";
  if (rule.mode === "silent") return "Cards only";
  const count = Object.values(rule.soundPaths).filter(Boolean).length;
  return count === 0 ? "Custom, no sounds set yet" : `${count} custom sound${count === 1 ? "" : "s"}`;
}

export function ruleHint(target: RuleTarget, rule: AlertRule | undefined): string {
  return [target.detail, summarize(rule)].filter(Boolean).join(" · ");
}

/** Known targets first, then rules whose provider or project the host no longer reports. */
export function ruleTargets(known: readonly RuleTarget[] | null, rules: Rules): RuleTarget[] {
  const ids = new Set((known ?? []).map((target) => target.id));
  const orphans = Object.entries(rules)
    .filter(([id]) => !ids.has(id))
    .map(([id, rule]) => ({ id, name: rule.name || id, detail: known ? "No longer on the plugin host" : "" }));
  return [...(known ?? []), ...orphans];
}

export function withBehavior(target: RuleTarget, rule: AlertRule | undefined, behavior: Behavior): AlertRule | null {
  if (behavior === "default") return null;
  return { name: target.name, mode: behavior, soundPaths: rule?.soundPaths ?? {} };
}

export function withSounds(
  target: RuleTarget, kinds: readonly AlertKind[], read: (kind: AlertKind) => string,
): AlertRule {
  const soundPaths: AlertRule["soundPaths"] = {};
  for (const kind of kinds) {
    const path = read(kind).trim();
    if (path) soundPaths[kind] = path;
  }
  return { name: target.name, mode: "custom", soundPaths };
}

export function replaceRule(rules: Rules, id: string, rule: AlertRule | null): Rules {
  const next = { ...rules };
  if (rule) next[id] = rule;
  else delete next[id];
  return next;
}

export const byName = (a: RuleTarget, b: RuleTarget) => a.name.localeCompare(b.name);
