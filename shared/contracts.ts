import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";
import { AlertCardSchema, AlertTargetSchema, FloatingThemeSchema } from "./alerts";
import { FloatingCornerSchema } from "./settings";

export const MAX_SOUND_BYTES = 1_048_576;

export const FLOATING_FAILURES = [
  "unsupported-platform",
  "helper-failed",
  "no-window",
  "no-click-stream",
  "invalid-theme",
] as const;
export type FloatingFailure = (typeof FLOATING_FAILURES)[number];

const ClientIdSchema = z.string().min(1);

export const ClaimWindowResultSchema = z.object({
  claimed: z.boolean(),
  reason: z.enum(FLOATING_FAILURES).optional(),
});
export type ClaimWindowResult = z.infer<typeof ClaimWindowResultSchema>;
export const claimWindowRpc = defineRpc({
  name: "alerts.claim-window",
  input: z.object({ clientId: ClientIdSchema, token: z.string().min(8) }),
  output: ClaimWindowResultSchema,
});

export const ShowFloatingInputSchema = z.object({
  clientId: ClientIdSchema,
  card: AlertCardSchema,
  theme: FloatingThemeSchema,
  corner: FloatingCornerSchema,
  durationMs: z.number().int().min(1000).max(60000),
  maxCards: z.number().int().min(1).max(6),
});
export type ShowFloatingInput = z.infer<typeof ShowFloatingInputSchema>;
export const ShowFloatingResultSchema = z.object({
  shown: z.boolean(),
  reason: z.enum(FLOATING_FAILURES).optional(),
});
export type ShowFloatingResult = z.infer<typeof ShowFloatingResultSchema>;
export const showFloatingRpc = defineRpc({
  name: "alerts.show-floating",
  input: ShowFloatingInputSchema,
  output: ShowFloatingResultSchema,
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
    mimeType: z.enum(["audio/mpeg", "audio/wav"]),
  }),
  z.object({ ok: z.literal(false), error: z.enum(SOUND_ERRORS) }),
]);
export type LoadSoundResult = z.infer<typeof LoadSoundResultSchema>;
export const loadSoundRpc = defineRpc({
  name: "alerts.load-sound",
  input: z.object({ path: z.string().min(1) }),
  output: LoadSoundResultSchema,
});

export const presenceSubscription = defineSubscription({
  name: "alerts.presence",
  input: z.object({ clientId: ClientIdSchema }),
  event: z.object({ key: z.string().min(1).optional() }),
});

export const ReportClientInputSchema = z.object({
  clientId: ClientIdSchema,
  used: z.boolean(),
  hostIds: z.array(z.string().min(1)),
});
export type ReportClientInput = z.infer<typeof ReportClientInputSchema>;
export const reportClientRpc = defineRpc({
  name: "alerts.report-client",
  input: ReportClientInputSchema,
  output: z.object({}),
});

export const ElectAlertInputSchema = z.object({ clientId: ClientIdSchema, hostId: z.string().min(1) });
export type ElectAlertInput = z.infer<typeof ElectAlertInputSchema>;
export const electAlertRpc = defineRpc({
  name: "alerts.elect",
  input: ElectAlertInputSchema,
  output: z.object({ alert: z.boolean() }),
});
