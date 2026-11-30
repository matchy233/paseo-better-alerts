import { z } from "zod";
import { ALERT_BADGE, type AgentTarget, type AlertCard } from "./alerts";
import type { AlertKind } from "./settings";

export const ATTENTION_EVENT = "agent_attention_required";

export const AttentionEventSchema = z.object({
  agentId: z.string().min(1),
  reason: z.enum(["finished", "error", "permission"]),
  timestamp: z.string(),
  notification: z
    .object({
      title: z.string(),
      body: z.string(),
      data: z.object({ workspaceId: z.string().optional() }),
    })
    .optional(),
});
export type AttentionEvent = z.infer<typeof AttentionEventSchema>;

export const KIND_BY_REASON: Record<AttentionEvent["reason"], AlertKind> = {
  finished: "completion",
  permission: "needsInput",
  error: "error",
};

const DEFAULT_BODY: Record<AlertKind, string> = {
  completion: "Finished",
  needsInput: "Needs your input",
  error: "Turn failed",
  terminalNeedsInput: "Waiting for input",
  terminalFinished: "Command finished",
};

export function attentionTarget(event: AttentionEvent, hostId: string): AgentTarget {
  return { type: "agent", hostId, agentId: event.agentId, workspaceId: event.notification?.data.workspaceId ?? null };
}

export function describeAlert({ event, host, agentTitle, sequence }: {
  event: AttentionEvent;
  host: { serverId: string; label: string };
  agentTitle: string | null;
  sequence: number;
}): AlertCard {
  const { agentId, notification } = event;
  const kind = KIND_BY_REASON[event.reason];
  const firstLine = notification?.body.split(/[\r\n]/, 1)[0];
  return {
    id: [host.serverId, agentId, kind, sequence].join(":"),
    kind,
    badge: ALERT_BADGE[kind],
    title: agentTitle ?? notification?.title ?? "Agent",
    body: firstLine ? firstLine.slice(0, 140) : DEFAULT_BODY[kind],
    hostLabel: host.label,
    target: attentionTarget(event, host.serverId),
  };
}

export function sampleCard(kind: AlertKind, sequence: number): AlertCard {
  return {
    id: "sample:" + sequence, kind, badge: ALERT_BADGE[kind], title: "Test alert",
    body: DEFAULT_BODY[kind], hostLabel: "Better alerts", target: null,
  };
}
