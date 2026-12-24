import { z } from "zod";
import { ALERT_BADGE, type AgentTarget, type AlertCard, type WorkspaceTarget } from "../../shared/alerts";
import { AgentIdSchema, WorkspaceIdSchema, type HostId, type WorkspaceId } from "../../shared/ids";
import type { AlertKind } from "../../shared/settings";

export const ATTENTION_EVENT = "agent_attention_required";

export const AttentionEventSchema = z.object({
  agentId: AgentIdSchema,
  reason: z.enum(["finished", "error", "permission"]),
  timestamp: z.string(),
  notification: z
    .object({
      title: z.string(),
      body: z.string(),
      data: z.object({ workspaceId: WorkspaceIdSchema.optional() }),
    })
    .optional(),
});
export type AttentionEvent = z.infer<typeof AttentionEventSchema>;

export const TERMINAL_ATTENTION_EVENT = "terminal_attention_required";

export const TerminalAttentionEventSchema = z.object({
  terminalId: z.string().min(1),
  cwd: z.string(),
  workspaceId: WorkspaceIdSchema.optional(),
  reason: z.enum(["finished", "needs_input"]),
  title: z.string(),
  body: z.string(),
});
export type TerminalAttentionEvent = z.infer<typeof TerminalAttentionEventSchema>;

export const PermissionKindSchema = z.enum(["tool", "plan", "question", "mode", "other"]);
export type PermissionKind = z.infer<typeof PermissionKindSchema>;

export const KIND_BY_TERMINAL_REASON: Record<TerminalAttentionEvent["reason"], AlertKind> = {
  needs_input: "terminalNeedsInput",
  finished: "terminalFinished",
};

export type AlertSignal =
  | { source: "agent"; event: AttentionEvent }
  | { source: "terminal"; event: TerminalAttentionEvent };

export function permissionAlertKind(permissionKind: PermissionKind | null | undefined): AlertKind {
  if (permissionKind === "question") return "question";
  if (permissionKind === "plan") return "planReady";
  return "needsInput";
}

export function signalKind(signal: AlertSignal, permissionKind?: PermissionKind | null): AlertKind {
  if (signal.source === "terminal") return KIND_BY_TERMINAL_REASON[signal.event.reason];
  if (signal.event.reason === "permission") return permissionAlertKind(permissionKind);
  return KIND_BY_REASON[signal.event.reason];
}

export function signalWorkspaceId(signal: AlertSignal, agentWorkspaceId: WorkspaceId | null): WorkspaceId | null {
  if (signal.source === "terminal") return signal.event.workspaceId ?? null;
  return signal.event.notification?.data.workspaceId ?? agentWorkspaceId;
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function utf8Bytes(text: string): number[] {
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i++) {
    let code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = ((code - 0xd800) << 10) + (next - 0xdc00) + 0x10000;
        i++;
      }
    }
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code < 0x10000) {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return bytes;
}

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

// Synchronous pure-TS SHA-256 so event keys work on insecure HTTP origins without leaking plaintext across hosts.
function sha256Hex(text: string): string {
  const msg = utf8Bytes(text);
  const bitLen = msg.length * 8;
  msg.push(0x80);
  while ((msg.length % 64) !== 56) msg.push(0);
  const hi = Math.floor(bitLen / 0x100000000);
  const lo = bitLen >>> 0;
  msg.push((hi >>> 24) & 0xff, (hi >>> 16) & 0xff, (hi >>> 8) & 0xff, hi & 0xff);
  msg.push((lo >>> 24) & 0xff, (lo >>> 16) & 0xff, (lo >>> 8) & 0xff, lo & 0xff);

  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let offset = 0; offset < msg.length; offset += 64) {
    for (let i = 0; i < 16; i++) {
      const j = offset + i * 4;
      w[i] = ((msg[j] << 24) | (msg[j + 1] << 16) | (msg[j + 2] << 8) | msg[j + 3]) >>> 0;
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + s1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (s0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7].map((v) => v.toString(16).padStart(8, "0")).join("");
}

export function signalEventKey(hostId: HostId, signal: AlertSignal): string {
  if (signal.source === "terminal") {
    const { terminalId, reason, cwd, title, body } = signal.event;
    return sha256Hex(JSON.stringify([hostId, "terminal", terminalId, reason, cwd, title, body]));
  }
  // Omit event.timestamp: Paseo generates it per-socket inside broadcastAgentAttention.
  const { agentId, reason, notification } = signal.event;
  return sha256Hex(JSON.stringify([hostId, "agent", agentId, reason, notification?.title ?? "", notification?.body ?? ""]));
}

export const KIND_BY_REASON: Record<AttentionEvent["reason"], AlertKind> = {
  finished: "completion",
  permission: "needsInput",
  error: "error",
};

const DEFAULT_BODY: Record<AlertKind, string> = {
  completion: "Finished",
  needsInput: "Needs your permission",
  question: "Asked a question",
  planReady: "Plan ready for review",
  error: "Turn failed",
  terminalNeedsInput: "Waiting for input",
  terminalFinished: "Command finished",
};

export function attentionTarget(event: AttentionEvent, hostId: HostId): AgentTarget {
  return { type: "agent", hostId, agentId: event.agentId, workspaceId: event.notification?.data.workspaceId ?? null };
}

export function terminalTarget(event: TerminalAttentionEvent, hostId: HostId): WorkspaceTarget | null {
  return event.workspaceId ? { type: "workspace", hostId, workspaceId: event.workspaceId } : null;
}

export function describeTerminalAlert({ event, host, sequence }: {
  event: TerminalAttentionEvent;
  host: { hostId: HostId; label: string };
  sequence: number;
}): AlertCard {
  const kind = KIND_BY_TERMINAL_REASON[event.reason];
  return {
    id: [host.hostId, event.terminalId, kind, sequence].join(":"),
    kind,
    badge: ALERT_BADGE[kind],
    title: event.body.split(/[\r\n]/, 1)[0].slice(0, 140) || "Terminal",
    body: event.cwd || DEFAULT_BODY[kind],
    hostLabel: host.label,
    target: terminalTarget(event, host.hostId),
  };
}

export function describeAlert({ event, host, agentTitle, kind, sequence }: {
  event: AttentionEvent;
  host: { hostId: HostId; label: string };
  agentTitle: string | null;
  kind?: AlertKind;
  sequence: number;
}): AlertCard {
  const { agentId, notification } = event;
  const resolvedKind = kind ?? KIND_BY_REASON[event.reason];
  const firstLine = notification?.body.split(/[\r\n]/, 1)[0];
  return {
    id: [host.hostId, agentId, resolvedKind, sequence].join(":"),
    kind: resolvedKind,
    badge: ALERT_BADGE[resolvedKind],
    title: agentTitle ?? notification?.title ?? "Agent",
    body: firstLine ? firstLine.slice(0, 140) : DEFAULT_BODY[resolvedKind],
    hostLabel: host.label,
    target: attentionTarget(event, host.hostId),
  };
}

export function sampleCard(kind: AlertKind, sequence: number): AlertCard {
  return {
    id: "sample:" + sequence, kind, badge: ALERT_BADGE[kind], title: "Test alert",
    body: DEFAULT_BODY[kind], hostLabel: "Better alerts", target: null,
  };
}
