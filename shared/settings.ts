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

export const FLOATING_CORNERS = ["bottom-right", "top-right"] as const;
export const FloatingCornerSchema = z.enum(FLOATING_CORNERS);
export type FloatingCorner = z.infer<typeof FloatingCornerSchema>;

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

function migrateLegacySettings(input: unknown): unknown {
  if (!isRecord(input) || !isRecord(input.events)) return input;
  const { events } = input;
  if (events.needsInput === undefined || (events.question !== undefined && events.planReady !== undefined)) return input;
  return {
    ...input,
    events: {
      ...events,
      question: events.question ?? events.needsInput,
      planReady: events.planReady ?? events.needsInput,
    },
  };
}

const RawAlertSettingsSchema = z.object({
  mode: AlertModeSchema.default("visual-and-sound"),
  muted: z.boolean().default(false),
  floatingEnabled: z.boolean().default(true),
  floatingCorner: FloatingCornerSchema.default("bottom-right"),
  fontFamily: z.string().default(""),
  autoDismissSeconds: z.literal(AUTO_DISMISS_SECONDS_OPTIONS).default(6),
  maxStackedCards: z.literal(MAX_STACKED_CARDS_OPTIONS).default(4),
  suppressWhenAgentFocused: z.boolean().default(true),
  includeSubagents: z.boolean().default(true),
  idleTimeoutMinutes: z.literal(IDLE_TIMEOUT_MINUTES_OPTIONS).default(0),
  providerRules: z.record(z.string(), AlertRuleSchema).default({}),
  projectRules: z.record(z.string(), AlertRuleSchema).default({}),
  updatedAt: z.number().int().nonnegative().default(0),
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
export type AlertSettingsPatch = Partial<Omit<AlertSettings, "updatedAt">>;

export function stampSettings(base: AlertSettings, patch: AlertSettingsPatch, now = Date.now()): AlertSettings {
  return { ...base, ...patch, updatedAt: Math.max(Math.floor(now), base.updatedAt + 1) };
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
