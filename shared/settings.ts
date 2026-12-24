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

export const SOUND_SOURCES = ["better-alerts", "notification-sounds"] as const;
export const SoundSourceSchema = z.enum(SOUND_SOURCES);
export type SoundSource = z.infer<typeof SoundSourceSchema>;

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

export const MIGRATED_FIELDS = [
  "surface",
  "corner",
  "idle",
  "question",
  "planReady",
  "ruleQuestion",
  "rulePlanReady",
] as const;
export type MigratedField = (typeof MIGRATED_FIELDS)[number];
const MigratedFieldSchema = z.enum(MIGRATED_FIELDS);
type InheritableField = MigratedField | "soundSource";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasMissingSoundSource(raw: Record<string, unknown>): boolean {
  if (raw.soundSource !== undefined) return false;
  return Array.isArray(raw.legacyFields) || isRecord(raw.events);
}

/** True when a raw stored settings object omits fields added after 0.3.2 (0.3.2 daemon/bundle payload). */
export function isWireLegacySettings(raw: unknown): boolean {
  if (!isRecord(raw)) return false;
  if (!("backgroundSurface" in raw) || !("idleTimeoutMinutes" in raw)) return true;
  if (!isRecord(raw.events)) return true;
  return !("question" in raw.events) || !("planReady" in raw.events);
}

/** True when a raw persisted/wire payload omits soundSource (pre-0.4.0 bundle or on-disk file). */
export function isMissingSoundSourceWire(raw: unknown): boolean {
  return isRecord(raw) && hasMissingSoundSource(raw);
}

/** True for raw older payloads and in-place migrated files that still carry unedited migrated defaults. */
export function isLegacySettings(raw: unknown): boolean {
  if (!isRecord(raw)) return false;
  if (Array.isArray(raw.legacyFields) && raw.legacyFields.length > 0) return true;
  if (raw.legacySoundSource === true) return true;
  return isWireLegacySettings(raw) || hasMissingSoundSource(raw);
}

function inferMigratedFields(input: Record<string, unknown>): MigratedField[] {
  const fields: MigratedField[] = [];
  if (input.backgroundSurface === undefined && typeof input.floatingEnabled === "boolean") {
    fields.push("surface");
  }
  if (
    input.floatingCorner !== "system" &&
    (input.backgroundSurface === undefined || input.idleTimeoutMinutes === undefined)
  ) {
    fields.push("corner");
  }
  if (input.idleTimeoutMinutes === undefined) {
    fields.push("idle");
  }
  const events = isRecord(input.events) ? input.events : undefined;
  const missingQuestion = !events || events.question === undefined;
  const missingPlanReady = !events || events.planReady === undefined;
  if (missingQuestion) fields.push("question");
  if (missingPlanReady) fields.push("planReady");
  if (missingQuestion) fields.push("ruleQuestion");
  if (missingPlanReady) fields.push("rulePlanReady");
  return fields;
}

function migrateLegacySettings(input: unknown): unknown {
  if (!isRecord(input)) return input;
  let next: Record<string, unknown> = input;
  const migratedFloating = next.backgroundSurface === undefined && typeof next.floatingEnabled === "boolean";
  const migratedEvents =
    isRecord(next.events) &&
    next.events.needsInput !== undefined &&
    (next.events.question === undefined || next.events.planReady === undefined);
  const missingSoundSource = hasMissingSoundSource(input);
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
  if ((migratedFloating || migratedEvents) && next.legacyFields === undefined) {
    const inferred = inferMigratedFields(input);
    if (inferred.length > 0) next = { ...next, legacyFields: inferred };
  }
  if (missingSoundSource && next.legacySoundSource === undefined) {
    next = { ...next, legacySoundSource: true };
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
  soundSource: SoundSourceSchema.default("better-alerts"),
  providerRules: z.record(z.string(), AlertRuleSchema).default({}),
  projectRules: z.record(z.string(), AlertRuleSchema).default({}),
  updatedAt: z.number().int().nonnegative().default(0),
  legacyFields: z.array(MigratedFieldSchema).optional(),
  legacySoundSource: z.boolean().optional(),
  legacyEditedRuleSounds: z.array(z.string()).optional(),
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
export type AlertSettingsPatch = Partial<
  Omit<AlertSettings, "updatedAt" | "legacyFields" | "legacySoundSource" | "legacyEditedRuleSounds">
>;

function editedMigratedFields(base: AlertSettings, patch: AlertSettingsPatch): Set<MigratedField> {
  const edited = new Set<MigratedField>();
  if (patch.backgroundSurface !== undefined) edited.add("surface");
  if (patch.floatingCorner !== undefined) edited.add("corner");
  if (patch.idleTimeoutMinutes !== undefined) edited.add("idle");
  if (
    patch.events &&
    (patch.events.question.enabled !== base.events.question.enabled ||
      patch.events.question.soundPath !== base.events.question.soundPath)
  ) {
    edited.add("question");
  }
  if (
    patch.events &&
    (patch.events.planReady.enabled !== base.events.planReady.enabled ||
      patch.events.planReady.soundPath !== base.events.planReady.soundPath)
  ) {
    edited.add("planReady");
  }
  return edited;
}

type SplitRuleKind = "question" | "planReady";
type RulesScope = "providerRules" | "projectRules";
const SPLIT_RULE_FIELD: Record<SplitRuleKind, MigratedField> = {
  question: "ruleQuestion",
  planReady: "rulePlanReady",
};

function ruleSoundSlot(scope: RulesScope, id: string, kind: SplitRuleKind): string {
  return `${scope}:${id}:${kind}`;
}

function collectEditedRuleSlots(
  scope: RulesScope,
  previous: Record<string, AlertRule>,
  next: Record<string, AlertRule>,
  trackedKinds: readonly SplitRuleKind[],
  out: Set<string>,
): void {
  const ids = new Set([...Object.keys(previous), ...Object.keys(next)]);
  for (const id of ids) {
    for (const kind of trackedKinds) {
      if ((previous[id]?.soundPaths[kind] ?? "") !== (next[id]?.soundPaths[kind] ?? "")) {
        out.add(ruleSoundSlot(scope, id, kind));
      }
    }
  }
}

function filterEditedRuleSlots(slots: Iterable<string>, remainingFields: readonly MigratedField[]): string[] {
  const keepQuestion = remainingFields.includes("ruleQuestion");
  const keepPlanReady = remainingFields.includes("rulePlanReady");
  if (!keepQuestion && !keepPlanReady) return [];
  const filtered = new Set<string>();
  for (const slot of slots) {
    if ((keepQuestion && slot.endsWith(":question")) || (keepPlanReady && slot.endsWith(":planReady"))) {
      filtered.add(slot);
    }
  }
  return [...filtered].sort();
}

export function stampSettings(
  base: AlertSettings,
  patch: AlertSettingsPatch,
  now = Date.now(),
): AlertSettings {
  const { legacyFields, legacySoundSource, legacyEditedRuleSounds, ...rest } = base;
  const edited = legacyFields?.length ? editedMigratedFields(base, patch) : null;
  const remaining = legacyFields?.filter((field) => !edited?.has(field)) ?? [];
  const keepLegacySoundSource = legacySoundSource === true && patch.soundSource === undefined;
  const trackedKinds: SplitRuleKind[] = [
    ...(remaining.includes("ruleQuestion") ? (["question"] as const) : []),
    ...(remaining.includes("rulePlanReady") ? (["planReady"] as const) : []),
  ];
  const editedSlots = new Set(legacyEditedRuleSounds ?? []);
  if (trackedKinds.length > 0) {
    if (patch.providerRules) {
      collectEditedRuleSlots("providerRules", base.providerRules, patch.providerRules, trackedKinds, editedSlots);
    }
    if (patch.projectRules) {
      collectEditedRuleSlots("projectRules", base.projectRules, patch.projectRules, trackedKinds, editedSlots);
    }
  }
  const nextEditedRuleSounds = filterEditedRuleSlots(editedSlots, remaining);
  return {
    ...rest,
    ...(remaining.length > 0 ? { legacyFields: remaining } : {}),
    ...(keepLegacySoundSource ? { legacySoundSource: true } : {}),
    ...(nextEditedRuleSounds.length > 0 ? { legacyEditedRuleSounds: nextEditedRuleSounds } : {}),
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

function legacyFieldSet(values: AlertSettings, raw?: unknown): Set<InheritableField> {
  const fields = new Set<InheritableField>(
    values.legacyFields !== undefined
      ? values.legacyFields
      : raw !== undefined && isRecord(raw) && isWireLegacySettings(raw)
        ? inferMigratedFields(raw)
        : [],
  );
  if (values.legacySoundSource === true || (raw !== undefined && isRecord(raw) && hasMissingSoundSource(raw))) {
    fields.add("soundSource");
  }
  return fields;
}

function mergeLegacyRules(
  bases: readonly AlertSettings[],
  incoming: Record<string, AlertRule>,
  rulesKey: RulesScope,
  inheritKinds: readonly SplitRuleKind[],
  incomingEditedSlots: ReadonlySet<string>,
  resolvedEditedSlots: Set<string>,
): Record<string, AlertRule> {
  if (inheritKinds.length === 0) return incoming;
  return Object.fromEntries(
    Object.entries(incoming).map(([id, rule]) => {
      const mergedSounds = { ...rule.soundPaths };
      for (const kind of inheritKinds) {
        const slot = ruleSoundSlot(rulesKey, id, kind);
        if (incomingEditedSlots.has(slot)) {
          resolvedEditedSlots.add(slot);
          continue;
        }
        if (mergedSounds[kind]) {
          resolvedEditedSlots.add(slot);
          continue;
        }
        const field = SPLIT_RULE_FIELD[kind];
        for (const base of bases) {
          const baseOwnsField = !legacyFieldSet(base).has(field);
          const baseEditedSlot = Boolean(base.legacyEditedRuleSounds?.includes(slot));
          const baseSound = base[rulesKey][id]?.soundPaths[kind];
          if (baseOwnsField || baseEditedSlot || baseSound) {
            if (baseSound) mergedSounds[kind] = baseSound;
            if (baseEditedSlot || baseSound) resolvedEditedSlots.add(slot);
            break;
          }
        }
      }
      return [id, { ...rule, soundPaths: mergedSounds }];
    }),
  );
}

/** Includes legacy floatingEnabled alongside backgroundSurface so older daemons do not default it to true. */
export function toWireSettings(values: AlertSettings): AlertSettings & { floatingEnabled: boolean } {
  return { ...values, floatingEnabled: values.backgroundSurface === "floating" };
}

/** Projects current settings to the pre-0.4.0 schema shape (omits soundSource and legacySoundSource). */
export function toPre040SnapshotValues(values: AlertSettings): Record<string, unknown> {
  const { soundSource: _soundSource, legacySoundSource: _legacySoundSource, ...rest } = values;
  return rest;
}

/** Projects current settings to the exact 0.3.2 schema shape (concrete corner, floatingEnabled, 5-key events & rules). */
export function toLegacySnapshotValues(
  values: AlertSettings,
  fallbackCorner: ResolvedCorner = "bottom-right",
): Record<string, unknown> {
  const {
    backgroundSurface,
    idleTimeoutMinutes: _idle,
    soundSource: _soundSource,
    legacyFields: _legacy,
    legacySoundSource: _legacySoundSource,
    legacyEditedRuleSounds: _editedSlots,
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
  const {
    legacyFields: _legacy,
    legacySoundSource: _legacySoundSource,
    legacyEditedRuleSounds: _editedSlots,
    ...rest
  } = values;
  return {
    ...rest,
    floatingEnabled: values.backgroundSurface === "floating",
    floatingCorner: values.floatingCorner === "system" ? fallbackCorner : values.floatingCorner,
    providerRules: stripLegacyRules(values.providerRules),
    projectRules: stripLegacyRules(values.projectRules),
  };
}

/**
 * Merges a newer legacy or partially migrated settings object against one or more peer bases (ordered newest-first)
 * so each unedited migrated feature inherits from the newest peer that explicitly owns it.
 */
export function mergeLegacySettings(
  current: AlertSettings | readonly AlertSettings[],
  incomingLegacy: unknown,
): AlertSettings | null {
  const parsed = AlertSettingsSchema.safeParse(incomingLegacy);
  if (!parsed.success) return null;
  const bases: readonly AlertSettings[] = Array.isArray(current) ? current : [current as AlertSettings];
  const wireLegacy = isWireLegacySettings(incomingLegacy);
  const {
    legacyFields: _legacy,
    legacySoundSource: _legacySoundSource,
    legacyEditedRuleSounds: incomingRuleSlots,
    ...migrated
  } = parsed.data;
  const inherit = legacyFieldSet(parsed.data, incomingLegacy);
  if (inherit.size === 0) return migrated;

  const findOwner = (field: InheritableField): AlertSettings | undefined =>
    bases.find((base) => !legacyFieldSet(base).has(field));

  const remaining: MigratedField[] = [];
  const resolveField = <T>(
    field: MigratedField,
    fallback: T,
    fromOwner: (owner: AlertSettings) => T,
  ): T => {
    if (!inherit.has(field)) return fallback;
    const owner = findOwner(field);
    if (!owner) {
      remaining.push(field);
      return fallback;
    }
    return fromOwner(owner);
  };

  const backgroundSurface = resolveField("surface", migrated.backgroundSurface, (owner) => {
    if (!wireLegacy) return owner.backgroundSurface;
    return (owner.backgroundSurface === "floating") === (migrated.backgroundSurface === "floating")
      ? owner.backgroundSurface
      : migrated.backgroundSurface;
  });
  const floatingCorner = resolveField("corner", migrated.floatingCorner, (owner) => {
    if (!wireLegacy) return owner.floatingCorner;
    return owner.floatingCorner === "system" ? "system" : migrated.floatingCorner;
  });
  const idleTimeoutMinutes = resolveField("idle", migrated.idleTimeoutMinutes, (owner) => owner.idleTimeoutMinutes);
  let soundSource = migrated.soundSource;
  let keepLegacySoundSource = false;
  if (inherit.has("soundSource")) {
    const owner = findOwner("soundSource");
    if (owner) {
      soundSource = owner.soundSource;
    } else {
      keepLegacySoundSource = true;
    }
  }
  const question = resolveField("question", migrated.events.question, (owner) => owner.events.question);
  const planReady = resolveField("planReady", migrated.events.planReady, (owner) => owner.events.planReady);

  const inheritRuleKinds: SplitRuleKind[] = [];
  for (const kind of ["question", "planReady"] as const) {
    const field = SPLIT_RULE_FIELD[kind];
    if (!inherit.has(field)) continue;
    inheritRuleKinds.push(kind);
    if (!findOwner(field)) remaining.push(field);
  }

  const incomingEditedSlots = new Set(incomingRuleSlots ?? []);
  const resolvedEditedSlots = new Set(incomingRuleSlots ?? []);
  const providerRules = mergeLegacyRules(
    bases,
    migrated.providerRules,
    "providerRules",
    inheritRuleKinds,
    incomingEditedSlots,
    resolvedEditedSlots,
  );
  const projectRules = mergeLegacyRules(
    bases,
    migrated.projectRules,
    "projectRules",
    inheritRuleKinds,
    incomingEditedSlots,
    resolvedEditedSlots,
  );
  const nextEditedRuleSounds = filterEditedRuleSlots(resolvedEditedSlots, remaining);

  return {
    ...migrated,
    ...(remaining.length > 0 ? { legacyFields: remaining } : {}),
    ...(keepLegacySoundSource ? { legacySoundSource: true } : {}),
    ...(nextEditedRuleSounds.length > 0 ? { legacyEditedRuleSounds: nextEditedRuleSounds } : {}),
    backgroundSurface,
    floatingCorner,
    idleTimeoutMinutes,
    soundSource,
    providerRules,
    projectRules,
    events: {
      ...migrated.events,
      question,
      planReady,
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
