import { z } from "zod";
import { AgentIdSchema, HostIdSchema, WorkspaceIdSchema } from "./ids";
import { AlertKindSchema, type AlertKind } from "./settings";

export const AgentTargetSchema = z.object({
  type: z.literal("agent"),
  hostId: HostIdSchema,
  agentId: AgentIdSchema,
  workspaceId: WorkspaceIdSchema.nullable(),
});
export const WorkspaceTargetSchema = z.object({
  type: z.literal("workspace"),
  hostId: HostIdSchema,
  workspaceId: WorkspaceIdSchema,
});
export const AlertTargetSchema = z.discriminatedUnion("type", [AgentTargetSchema, WorkspaceTargetSchema]);
export type AgentTarget = z.infer<typeof AgentTargetSchema>;
export type WorkspaceTarget = z.infer<typeof WorkspaceTargetSchema>;
export type AlertTarget = z.infer<typeof AlertTargetSchema>;

export const AlertCardSchema = z.object({
  id: z.string().min(1),
  kind: AlertKindSchema,
  badge: z.string(),
  title: z.string(),
  body: z.string(),
  hostLabel: z.string(),
  target: AlertTargetSchema.nullable(),
});
export type AlertCard = z.infer<typeof AlertCardSchema>;

export const ALERT_BADGE: Record<AlertKind, string> = {
  completion: "Completed",
  needsInput: "Needs permission",
  question: "Question",
  planReady: "Plan ready",
  error: "Error",
  terminalNeedsInput: "Terminal needs input",
  terminalFinished: "Terminal finished",
};
export const ALERT_GLYPH: Record<AlertKind, string> = {
  completion: "✓",
  needsInput: "?",
  question: "?",
  planReady: "≡",
  error: "!",
  terminalNeedsInput: ">",
  terminalFinished: "$",
};

export const FloatingThemeSchema = z.object({
  surface: z.string(),
  border: z.string(),
  foreground: z.string(),
  foregroundMuted: z.string(),
  accent: z.string(),
});
export type FloatingTheme = z.infer<typeof FloatingThemeSchema>;

export interface AlertThemeColors {
  surface1: string;
  border: string;
  foreground: string;
  foregroundMuted: string;
  statusSuccess: string;
  statusWarning: string;
  statusDanger: string;
}

export function floatingThemeFor(kind: AlertKind, colors: AlertThemeColors): FloatingTheme {
  const accent: Record<AlertKind, string> = {
    completion: colors.statusSuccess,
    needsInput: colors.statusWarning,
    question: colors.statusWarning,
    planReady: colors.statusWarning,
    error: colors.statusDanger,
    terminalNeedsInput: colors.statusWarning,
    terminalFinished: colors.statusSuccess,
  };
  return {
    surface: colors.surface1,
    border: colors.border,
    foreground: colors.foreground,
    foregroundMuted: colors.foregroundMuted,
    accent: accent[kind],
  };
}
