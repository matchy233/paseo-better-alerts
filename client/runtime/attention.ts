import { z } from "zod";
import { ALERT_BADGE, type AgentTarget, type AlertCard, type WorkspaceTarget } from "../../shared/alerts";
import type { AlertKind } from "../../shared/settings";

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

export const TERMINAL_ATTENTION_EVENT = "terminal_attention_required";

export const TerminalAttentionEventSchema = z.object({
  terminalId: z.string().min(1),
  cwd: z.string(),
  workspaceId: z.string().optional(),
  reason: z.enum(["finished", "needs_input"]),
  title: z.string(),
  body: z.string(),
});
export type TerminalAttentionEvent = z.infer<typeof TerminalAttentionEventSchema>;

export const KIND_BY_TERMINAL_REASON: Record<TerminalAttentionEvent["reason"], AlertKind> = {
  needs_input: "terminalNeedsInput",
  finished: "terminalFinished",
};

export type AlertSignal =
  | { source: "agent"; event: AttentionEvent }
  | { source: "terminal"; event: TerminalAttentionEvent };

export const signalKind = (signal: AlertSignal): AlertKind =>
  signal.source === "agent" ? KIND_BY_REASON[signal.event.reason] : KIND_BY_TERMINAL_REASON[signal.event.reason];

export function signalWorkspaceId(signal: AlertSignal, agentWorkspaceId: string | null): string | null {
  if (signal.source === "terminal") return signal.event.workspaceId ?? null;
  return signal.event.notification?.data.workspaceId ?? agentWorkspaceId;
}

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

export function terminalTarget(event: TerminalAttentionEvent, hostId: string): WorkspaceTarget | null {
  return event.workspaceId ? { type: "workspace", hostId, workspaceId: event.workspaceId } : null;
}

export function describeTerminalAlert({ event, host, sequence }: {
  event: TerminalAttentionEvent;
  host: { serverId: string; label: string };
  sequence: number;
}): AlertCard {
  const kind = KIND_BY_TERMINAL_REASON[event.reason];
  return {
    id: [host.serverId, event.terminalId, kind, sequence].join(":"),
    kind,
    badge: ALERT_BADGE[kind],
    title: event.body.split(/[\r\n]/, 1)[0].slice(0, 140) || "Terminal",
    body: event.cwd || DEFAULT_BODY[kind],
    hostLabel: host.label,
    target: terminalTarget(event, host.serverId),
  };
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
