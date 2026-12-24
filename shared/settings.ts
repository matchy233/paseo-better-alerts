import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const ALERT_KINDS = [
  "needsInput",
  "question",
  "planReady",
  "error",
  "completion",
  "terminalNeedsInput",
  "terminalFinished",
] as const;
export const AlertKindSchema = z.enum(ALERT_KINDS);
export type AlertKind = z.infer<typeof AlertKindSchema>;

export const ALERT_MODES = ["off", "sound", "visual", "visual-and-sound"] as const;
export const AlertModeSchema = z.enum(ALERT_MODES);
export type AlertMode = z.infer<typeof AlertModeSchema>;

export const BACKGROUND_SURFACES = ["floating", "system", "in-app"] as const;
export const BackgroundSurfaceSchema = z.enum(BACKGROUND_SURFACES);
export type BackgroundSurface = z.infer<typeof BackgroundSurfaceSchema>;

export const RESOLVED_CORNERS = ["bottom-right", "top-right"] as const;
export const ResolvedCornerSchema = z.enum(RESOLVED_CORNERS);
export type ResolvedCorner = z.infer<typeof ResolvedCornerSchema>;

export const FLOATING_CORNERS = ["system", ...RESOLVED_CORNERS] as const;
export const FloatingCornerSchema = z.enum(FLOATING_CORNERS);
export type FloatingCorner = z.infer<typeof FloatingCornerSchema>;

export function resolveCorner(corner: FloatingCorner, platform: string | null): ResolvedCorner {
  if (corner !== "system") return corner;
  return platform === "darwin" ? "top-right" : "bottom-right";
}

export const AUTO_DISMISS_SECONDS_OPTIONS = [3, 4, 6, 8, 10, 15, 30] as const;
export const MAX_STACKED_CARDS_OPTIONS = [1, 2, 3, 4, 5, 6] as const;
export const IDLE_TIMEOUT_MINUTES_OPTIONS = [0, 3, 5, 10, 15, 30] as const;
export type IdleTimeoutMinutes = (typeof IDLE_TIMEOUT_MINUTES_OPTIONS)[number];

const eventSettings = (enabled: boolean) =>
  z.object({ enabled: z.boolean().default(enabled), soundPath: z.string().default("") }).prefault({});

export const RULE_MODES = ["custom", "silent", "off"] as const;
export const RuleModeSchema = z.enum(RULE_MODES);
export type RuleMode = z.infer<typeof RuleModeSchema>;

export const AlertRuleSchema = z.object({
  name: z.string().default(""),
  mode: RuleModeSchema.default("custom"),
  soundPaths: z.partialRecord(AlertKindSchema, z.string()).default({}),
});
export type AlertRule = z.infer<typeof AlertRuleSchema>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** True when a raw stored settings object omits fields added in the current schema (0.3.2 daemon/bundle payload). */
export function isWireLegacySettings(raw: unknown): boolean {
  if (!isRecord(raw)) return false;
  if (!("backgroundSurface" in raw) || !("idleTimeoutMinutes" in raw)) return true;
  if (!isRecord(raw.events)) return true;
  return !("question" in raw.events) || !("planReady" in raw.events);
}

/** True for both raw 0.3.2 payloads and in-place migrated 0.3.2 files whose new-only fields are still defaults. */
export function isLegacySettings(raw: unknown): boolean {
  if (!isRecord(raw)) return false;
  return raw.legacyMigrated === true || isWireLegacySettings(raw);
}

function migrateLegacySettings(input: unknown): unknown {
  if (!isRecord(input)) return input;
  let next: Record<string, unknown> = input;
  const migratedFloating = next.backgroundSurface === undefined && typeof next.floatingEnabled === "boolean";
  const migratedEvents =
    isRecord(next.events) &&
    next.events.needsInput !== undefined &&
    (next.events.question === undefined || next.events.planReady === undefined);
  if (migratedFloating) {
    next = { ...next, backgroundSurface: next.floatingEnabled ? "floating" : "in-app" };
  }
  if (migratedEvents && isRecord(next.events)) {
    const { events } = next;
    next = {
      ...next,
      events: {
        ...events,
        question: events.question ?? events.needsInput,
        planReady: events.planReady ?? events.needsInput,
      },
    };
  }
  if (migratedFloating || migratedEvents) {
    next = { ...next, legacyMigrated: true };
  }
  return next;
}

const RawAlertSettingsSchema = z.object({
  mode: AlertModeSchema.default("visual-and-sound"),
  muted: z.boolean().default(false),
  backgroundSurface: BackgroundSurfaceSchema.default("floating"),
  floatingCorner: FloatingCornerSchema.default("system"),
  fontFamily: z.string().default(""),
  autoDismissSeconds: z.literal(AUTO_DISMISS_SECONDS_OPTIONS).default(6),
  maxStackedCards: z.literal(MAX_STACKED_CARDS_OPTIONS).default(4),
  suppressWhenAgentFocused: z.boolean().default(true),
  includeSubagents: z.boolean().default(true),
  idleTimeoutMinutes: z.literal(IDLE_TIMEOUT_MINUTES_OPTIONS).default(0),
  providerRules: z.record(z.string(), AlertRuleSchema).default({}),
  projectRules: z.record(z.string(), AlertRuleSchema).default({}),
  updatedAt: z.number().int().nonnegative().default(0),
  legacyMigrated: z.literal(true).optional(),
  events: z
    .object({
      needsInput: eventSettings(true),
      question: eventSettings(true),
      planReady: eventSettings(true),
      error: eventSettings(true),
      completion: eventSettings(false),
      terminalNeedsInput: eventSettings(true),
      terminalFinished: eventSettings(false),
    })
    .prefault({}),
});

export const AlertSettingsSchema = z.preprocess(migrateLegacySettings, RawAlertSettingsSchema);
export type AlertSettings = z.infer<typeof AlertSettingsSchema>;
export type AlertSettingsPatch = Partial<Omit<AlertSettings, "updatedAt" | "legacyMigrated">>;

function changedSplitRules(
  previous: Record<string, AlertRule>,
  next: Record<string, AlertRule>,
): boolean {
  const ids = new Set([...Object.keys(previous), ...Object.keys(next)]);
  for (const id of ids) {
    const prevSounds = previous[id]?.soundPaths;
    const nextSounds = next[id]?.soundPaths;
    if (prevSounds?.question !== nextSounds?.question || prevSounds?.planReady !== nextSounds?.planReady) {
      return true;
    }
  }
  return false;
}

function touchesCurrentOnlyFields(base: AlertSettings, patch: AlertSettingsPatch): boolean {
  if (patch.backgroundSurface !== undefined || patch.idleTimeoutMinutes !== undefined) return true;
  if (patch.floatingCorner === "system") return true;
  if (patch.events) {
    if (
      patch.events.question.enabled !== base.events.question.enabled ||
      patch.events.question.soundPath !== base.events.question.soundPath ||
      patch.events.planReady.enabled !== base.events.planReady.enabled ||
      patch.events.planReady.soundPath !== base.events.planReady.soundPath
    ) {
      return true;
    }
  }
  if (patch.providerRules && changedSplitRules(base.providerRules, patch.providerRules)) return true;
  if (patch.projectRules && changedSplitRules(base.projectRules, patch.projectRules)) return true;
  return false;
}

export function stampSettings(
  base: AlertSettings,
  patch: AlertSettingsPatch,
  now = Date.now(),
): AlertSettings {
  const { legacyMigrated, ...rest } = base;
  const keepLegacy = Boolean(legacyMigrated) && !touchesCurrentOnlyFields(base, patch);
  return {
    ...rest,
    ...(keepLegacy ? { legacyMigrated: true as const } : {}),
    ...patch,
    updatedAt: Math.max(Math.floor(now), base.updatedAt + 1),
  };
}

const LEGACY_ALERT_KINDS = new Set<string>([
  "needsInput",
  "error",
  "completion",
  "terminalNeedsInput",
  "terminalFinished",
]);

function stripLegacyRules(rules: Record<string, AlertRule>): Record<string, AlertRule> {
  return Object.fromEntries(
    Object.entries(rules).map(([id, rule]) => [
      id,
      {
        ...rule,
        soundPaths: Object.fromEntries(
          Object.entries(rule.soundPaths).filter(([kind]) => LEGACY_ALERT_KINDS.has(kind)),
        ),
      },
    ]),
  );
}

function mergeLegacyRules(
  current: Record<string, AlertRule>,
  incoming: Record<string, AlertRule>,
): Record<string, AlertRule> {
  return Object.fromEntries(
    Object.entries(incoming).map(([id, rule]) => {
      const existing = current[id]?.soundPaths;
      const preserved = existing
        ? Object.fromEntries(Object.entries(existing).filter(([kind]) => !LEGACY_ALERT_KINDS.has(kind)))
        : {};
      return [id, { ...rule, soundPaths: { ...preserved, ...rule.soundPaths } }];
    }),
  );
}

/** Includes legacy floatingEnabled alongside backgroundSurface so older daemons do not default it to true. */
export function toWireSettings(values: AlertSettings): AlertSettings & { floatingEnabled: boolean } {
  return { ...values, floatingEnabled: values.backgroundSurface === "floating" };
}

/** Projects current settings to the exact 0.3.2 schema shape (concrete corner, floatingEnabled, 5-key events & rules). */
export function toLegacySnapshotValues(
  values: AlertSettings,
  fallbackCorner: ResolvedCorner = "bottom-right",
): Record<string, unknown> {
  const {
    backgroundSurface,
    idleTimeoutMinutes: _idle,
    legacyMigrated: _legacy,
    floatingCorner,
    providerRules,
    projectRules,
    events,
    ...rest
  } = values;
  const { question: _q, planReady: _p, ...legacyEvents } = events;
  return {
    ...rest,
    floatingEnabled: backgroundSurface === "floating",
    floatingCorner: floatingCorner === "system" ? fallbackCorner : floatingCorner,
    providerRules: stripLegacyRules(providerRules),
    projectRules: stripLegacyRules(projectRules),
    events: legacyEvents,
  };
}

/** Adapts current settings so 0.3.2 daemons (concrete corner enum, 5-key rule soundPaths, floatingEnabled) accept writes. */
export function toLegacyWireSettings(
  values: AlertSettings,
  fallbackCorner: ResolvedCorner = "bottom-right",
): AlertSettings & { floatingEnabled: boolean } {
  const { legacyMigrated: _legacy, ...rest } = values;
  return {
    ...rest,
    floatingEnabled: values.backgroundSurface === "floating",
    floatingCorner: values.floatingCorner === "system" ? fallbackCorner : values.floatingCorner,
    providerRules: stripLegacyRules(values.providerRules),
    projectRules: stripLegacyRules(values.projectRules),
  };
}

/** Merges a newer legacy settings object onto current settings without wiping split events or idle/surface options. */
export function mergeLegacySettings(current: AlertSettings, incomingLegacy: unknown): AlertSettings | null {
  const parsed = AlertSettingsSchema.safeParse(incomingLegacy);
  if (!parsed.success) return null;
  const { legacyMigrated: _legacy, ...migrated } = parsed.data;
  const sameFloating = (current.backgroundSurface === "floating") === (migrated.backgroundSurface === "floating");
  return {
    ...migrated,
    backgroundSurface: sameFloating ? current.backgroundSurface : migrated.backgroundSurface,
    floatingCorner: current.floatingCorner === "system" ? "system" : migrated.floatingCorner,
    idleTimeoutMinutes: current.idleTimeoutMinutes,
    providerRules: mergeLegacyRules(current.providerRules, migrated.providerRules),
    projectRules: mergeLegacyRules(current.projectRules, migrated.projectRules),
    events: {
      ...migrated.events,
      question: current.events.question,
      planReady: current.events.planReady,
    },
  };
}

export const SETTINGS_ID = "alerts";
export const alertSettings = defineSettings({
  id: SETTINGS_ID,
  scope: "host",
  version: 1,
  schema: AlertSettingsSchema,
});

export const SETTINGS_SCREEN_ID = "better-alerts";
export const JUMP_SCREEN_ID = "jump";
