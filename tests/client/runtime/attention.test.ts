import { expect, it } from "vitest";
import {
  AttentionEventSchema, TerminalAttentionEventSchema, describeAlert, describeTerminalAlert, sampleCard, signalKind,
} from "../../../client/runtime/attention";
import { agentId, hostId, workspaceId } from "../../ids";

const host = { hostId: hostId("remote"), label: "Build host" };
const event = { agentId: agentId("agent"), timestamp: "2026-01-01T00:00:00Z" };

it.each([
  ["finished", "completion", "Completed", "Finished"],
  ["permission", "needsInput", "Needs input", "Needs your input"],
  ["error", "error", "Error", "Turn failed"],
] as const)("describes %s even without a notification", (reason, kind, badge, body) => {
  expect(describeAlert({ event: { ...event, reason }, host, agentTitle: null, sequence: 2 })).toEqual({
    id: "remote:agent:" + kind + ":2", kind, badge, body, hostLabel: "Build host", title: "Agent",
    target: { type: "agent", hostId: "remote", agentId: "agent", workspaceId: null },
  });
  expect(sampleCard(kind, 3)).toMatchObject({ kind, badge, target: null });
});

it("prefers the agent title and keeps just 140 characters of the first preview line", () => {
  const seen = AttentionEventSchema.parse({
    ...event, reason: "finished", shouldNotify: false,
    notification: { title: "Notification title", body: "a".repeat(160) + "\r\nMore", data: { workspaceId: "work" } },
  });
  const card = (agentTitle: string | null) => describeAlert({ event: seen, host, agentTitle, sequence: 2 });
  expect(card(null)).toMatchObject({ title: "Notification title", body: "a".repeat(140), target: { workspaceId: "work" } });
  expect(card("Agent title").title).toBe("Agent title");
  expect(AttentionEventSchema.safeParse({ ...event, reason: "unrecognized" }).success).toBe(false);
});

it.each([
  ["terminalNeedsInput", "Terminal needs input", "Waiting for input"],
  ["terminalFinished", "Terminal finished", "Command finished"],
] as const)("has a sample card for %s", (kind, badge, body) => {
  expect(sampleCard(kind, 1)).toMatchObject({ kind, badge, body, target: null });
});

const terminal = { terminalId: "t1", cwd: "/repo", workspaceId: workspaceId("w1"), title: "Terminal needs input", body: "build" };

it("parses the stock terminal payload and rejects bad ones", () => {
  const stock = { ...terminal, reason: "needs_input", shouldNotify: false, serverId: "s" };
  expect(TerminalAttentionEventSchema.parse(stock)).toEqual({ ...terminal, reason: "needs_input" });
  expect(TerminalAttentionEventSchema.safeParse({ ...stock, reason: "other" }).success).toBe(false);
  expect(TerminalAttentionEventSchema.safeParse({ ...stock, terminalId: "" }).success).toBe(false);
});

it.each([
  ["needs_input", "terminalNeedsInput", "Terminal needs input"],
  ["finished", "terminalFinished", "Terminal finished"],
] as const)("describes a terminal that %s", (reason, kind, badge) => {
  const event = { ...terminal, reason };
  expect(signalKind({ source: "terminal", event })).toBe(kind);
  expect(describeTerminalAlert({ event, host, sequence: 4 })).toEqual({
    id: `remote:t1:${kind}:4`, kind, badge, title: "build", body: "/repo", hostLabel: "Build host",
    target: { type: "workspace", hostId: "remote", workspaceId: "w1" },
  });
});

it("cuts terminal names, falls back for empty fields and drops a missing workspace", () => {
  const event = { ...terminal, reason: "finished" as const };
  const card = (patch: object) => describeTerminalAlert({ event: { ...event, ...patch }, host, sequence: 1 });
  expect(card({ body: "x".repeat(200) + "\nmore" }).title).toBe("x".repeat(140));
  expect(card({ body: "one\r\ntwo" }).title).toBe("one");
  expect(card({ body: "", cwd: "" })).toMatchObject({ title: "Terminal", body: "Command finished" });
  expect(card({ workspaceId: undefined }).target).toBeNull();
  expect(card({ workspaceId: "" }).target).toBeNull();
  expect(signalKind({ source: "agent", event: { agentId: agentId("a"), reason: "error", timestamp: "" } })).toBe("error");
});
