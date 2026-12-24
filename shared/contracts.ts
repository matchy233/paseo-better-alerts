import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";
import { AlertCardSchema, AlertTargetSchema, FloatingThemeSchema } from "./alerts";
import { CaptureTokenSchema, ClientIdSchema, DaemonServerIdSchema, HostIdSchema } from "./ids";
import { AlertKindSchema, ResolvedCornerSchema } from "./settings";

export const MAX_SOUND_BYTES = 1_048_576;
export const MAX_NOTIFICATION_SOUND_BYTES = 5 * 1024 * 1024;
export const SOUND_MIME_TYPES = [
  "audio/mpeg",
  "audio/wav",
  "audio/ogg",
  "audio/mp4",
  "audio/aac",
  "audio/flac",
] as const;
export const SoundMimeTypeSchema = z.enum(SOUND_MIME_TYPES);
export type SoundMimeType = z.infer<typeof SoundMimeTypeSchema>;

export const FLOATING_FAILURES = [
  "unsupported-platform",
  "helper-failed",
  "no-window",
  "no-click-stream",
  "invalid-theme",
] as const;
export type FloatingFailure = (typeof FLOATING_FAILURES)[number];
export const FloatingFailureSchema = z.enum(FLOATING_FAILURES);
export const FloatingOutcomeSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true) }),
  z.object({ ok: z.literal(false), reason: FloatingFailureSchema }),
]);
export type FloatingOutcome = z.infer<typeof FloatingOutcomeSchema>;

export const claimWindowRpc = defineRpc({
  name: "alerts.claim-window",
  input: z.object({ clientId: ClientIdSchema, token: CaptureTokenSchema, desktopDaemonId: DaemonServerIdSchema.nullable() }),
  output: FloatingOutcomeSchema,
});

export const ShowFloatingInputSchema = z.object({
  clientId: ClientIdSchema,
  card: AlertCardSchema,
  theme: FloatingThemeSchema,
  corner: ResolvedCornerSchema,
  fontFamily: z.string().default(""),
  durationMs: z.number().int().min(1000).max(60000),
  maxCards: z.number().int().min(1).max(6),
});
export type ShowFloatingInput = z.infer<typeof ShowFloatingInputSchema>;
export const showFloatingRpc = defineRpc({
  name: "alerts.show-floating",
  input: ShowFloatingInputSchema,
  output: FloatingOutcomeSchema,
});

export const FloatingClickSchema = z.object({
  cardId: z.string(),
  target: AlertTargetSchema.nullable(),
});
export type FloatingClick = z.infer<typeof FloatingClickSchema>;
export const floatingClicksSubscription = defineSubscription({
  name: "alerts.floating-clicks",
  input: z.object({ clientId: ClientIdSchema }),
  event: FloatingClickSchema,
});

export const SOUND_ERRORS = [
  "not-absolute",
  "unsupported-type",
  "not-found",
  "not-a-file",
  "too-large",
  "invalid-audio",
  "read-failed",
] as const;
export type SoundError = (typeof SOUND_ERRORS)[number];

export const LoadSoundResultSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    base64: z.string(),
    mimeType: SoundMimeTypeSchema,
  }),
  z.object({ ok: z.literal(false), error: z.enum(SOUND_ERRORS) }),
]);
export type LoadSoundResult = z.infer<typeof LoadSoundResultSchema>;
export const loadSoundRpc = defineRpc({
  name: "alerts.load-sound",
  input: z.object({ path: z.string().min(1) }),
  output: LoadSoundResultSchema,
});

export const SystemSoundSchema = z.object({ name: z.string(), path: z.string() });
export type SystemSound = z.infer<typeof SystemSoundSchema>;
export const listSystemSoundsRpc = defineRpc({
  name: "alerts.list-system-sounds",
  input: z.object({}),
  output: z.object({ sounds: z.array(SystemSoundSchema) }),
});

export const NotificationSoundsInfoInputSchema = z.object({
  includeSounds: z.boolean().default(true),
});
export type NotificationSoundsInfoInput = z.input<typeof NotificationSoundsInfoInputSchema>;

export const NotificationSoundsInfoSchema = z.object({
  available: z.boolean(),
  pluginInstalled: z.boolean(),
  pluginEnabled: z.boolean(),
  settingsFound: z.boolean(),
  settingsEnabled: z.boolean(),
  hasSounds: z.boolean().optional(),
  sounds: z.array(SystemSoundSchema),
});
export type NotificationSoundsInfo = z.infer<typeof NotificationSoundsInfoSchema>;
export const notificationSoundsInfoRpc = defineRpc({
  name: "alerts.notification-sounds-info",
  input: NotificationSoundsInfoInputSchema,
  output: NotificationSoundsInfoSchema,
});

export const ResolveNotificationSoundInputSchema = z.object({
  kind: AlertKindSchema,
  provider: z.string().nullable(),
  projectId: z.string().nullable(),
  projectLookupFailed: z.boolean().optional(),
});
export type ResolveNotificationSoundInput = z.infer<typeof ResolveNotificationSoundInputSchema>;
export const ResolveNotificationSoundResultSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("play"), base64: z.string(), mimeType: SoundMimeTypeSchema }),
  z.object({ status: z.literal("silent") }),
  z.object({ status: z.literal("fallback") }),
]);
export type ResolveNotificationSoundResult = z.infer<typeof ResolveNotificationSoundResultSchema>;
export const resolveNotificationSoundRpc = defineRpc({
  name: "alerts.resolve-notification-sound",
  input: ResolveNotificationSoundInputSchema,
  output: ResolveNotificationSoundResultSchema,
});

export const presenceSubscription = defineSubscription({
  name: "alerts.presence",
  input: z.object({ clientId: ClientIdSchema }),
  event: z.object({ key: z.string().min(1).optional() }),
});

export const ReportClientInputSchema = z.object({
  clientId: ClientIdSchema,
  used: z.boolean(),
  idleMs: z.number().int().nonnegative().optional(),
  hostIds: z.array(HostIdSchema),
});
export type ReportClientInput = z.infer<typeof ReportClientInputSchema>;
export const reportClientRpc = defineRpc({
  name: "alerts.report-client",
  input: ReportClientInputSchema,
  output: z.object({}),
});

export const ElectAlertInputSchema = z.object({
  clientId: ClientIdSchema,
  hostId: HostIdSchema,
  eventKey: z.string().min(1).optional(),
  idleTimeoutMs: z.number().int().nonnegative().optional(),
});
export type ElectAlertInput = z.infer<typeof ElectAlertInputSchema>;
export const electAlertRpc = defineRpc({
  name: "alerts.elect",
  input: ElectAlertInputSchema,
  output: z.object({ alert: z.boolean() }),
});
