import type { AlertKind, AlertRule, AlertSettings } from "../../shared/settings";
import type { ProjectId } from "../../shared/ids";

export interface AlertSource {
  provider: string | null;
  projectId: ProjectId | null;
  subagent: boolean;
}

export interface PlanContext {
  windowFocused: boolean;
  agentFocused: boolean;
  floatingReady: boolean;
  systemNotificationReady: boolean;
  source: AlertSource;
}

export interface AlertPlan {
  /** The sound file to play, "" for the built-in chime, or null for no sound. */
  sound: string | null;
  visual: "none" | "toast" | "floating" | "system";
}

type RuleOutcome = { alert: false } | { alert: true; sound: string | null };

function ruleOutcome(rule: AlertRule | undefined, kind: AlertKind): RuleOutcome | null {
  if (!rule) return null;
  if (rule.mode === "off") return { alert: false };
  if (rule.mode === "silent") return { alert: true, sound: null };
  const path = rule.soundPaths[kind];
  return path ? { alert: true, sound: path } : null;
}

function applyRules(settings: AlertSettings, kind: AlertKind, source: AlertSource): RuleOutcome {
  if (source.subagent && !settings.includeSubagents) return { alert: false };
  const project = source.projectId === null ? undefined : settings.projectRules[source.projectId];
  const provider = source.provider === null ? undefined : settings.providerRules[source.provider];
  return ruleOutcome(project, kind) ?? ruleOutcome(provider, kind) ?? { alert: true, sound: settings.events[kind].soundPath };
}

function alertsEnabled(settings: AlertSettings, kind: AlertKind): boolean {
  return !settings.muted && settings.mode !== "off" && settings.events[kind].enabled;
}

const NO_ALERT: AlertPlan = { sound: null, visual: "none" };

export const isSilentPlan = (plan: AlertPlan) => plan.sound === null && plan.visual === "none";

function visualFor(
  settings: AlertSettings,
  { windowFocused, floatingReady, systemNotificationReady }: PlanContext,
): AlertPlan["visual"] {
  if (windowFocused) return "toast";
  if (settings.backgroundSurface === "floating") return floatingReady ? "floating" : "toast";
  if (settings.backgroundSurface === "system") return systemNotificationReady ? "system" : "toast";
  return "toast";
}

export function planAlert(settings: AlertSettings, kind: AlertKind, context: PlanContext): AlertPlan {
  const { mode, suppressWhenAgentFocused } = settings;
  const suppressed = suppressWhenAgentFocused && context.windowFocused && context.agentFocused;
  if (!alertsEnabled(settings, kind) || suppressed) return NO_ALERT;
  const rule = applyRules(settings, kind, context.source);
  if (!rule.alert) return NO_ALERT;
  const sound = mode === "visual" ? null : rule.sound;
  if (mode === "sound") return sound === null ? NO_ALERT : { sound, visual: "none" };
  return { sound, visual: visualFor(settings, context) };
}

export function sameComposer(focused: readonly unknown[], target: readonly unknown[]): boolean {
  return focused.length > 0 && focused[0] === target[0];
}
