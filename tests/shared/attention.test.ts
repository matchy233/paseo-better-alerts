import { expect, it } from "vitest";
import { AttentionEventSchema, describeAlert, sampleCard } from "../../shared/attention";

const host = { serverId: "remote", label: "Build host" };
const event = { agentId: "agent", timestamp: "2026-01-01T00:00:00Z" };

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
