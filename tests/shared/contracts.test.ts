import { expect, it } from "vitest";
import {
  FloatingClickSchema, claimWindowRpc, daemonIdRpc, electAlertRpc, floatingClicksSubscription, listSystemSoundsRpc, loadSoundRpc,
  presenceSubscription, reportClientRpc, showFloatingRpc,
} from "../../shared/contracts";

it("defines all alert names and parses the inputs, including a test card with no target", () => {
  const clientId = "client";
  const card = { id: "sample", kind: "completion", badge: "Completed", title: "", body: "", hostLabel: "", target: null };
  const theme = { surface: "", border: "", foreground: "", foregroundMuted: "", accent: "" };
  const show = { clientId, card, theme, corner: "bottom-right", fontFamily: "", durationMs: 6000, maxCards: 4 };
  for (const [contract, name, input] of [
    [claimWindowRpc, "alerts.claim-window", { clientId, token: "test-token" }],
    [showFloatingRpc, "alerts.show-floating", show],
    [floatingClicksSubscription, "alerts.floating-clicks", { clientId }],
    [loadSoundRpc, "alerts.load-sound", { path: "sound.wav" }],
    [listSystemSoundsRpc, "alerts.list-system-sounds", {}],
  ] as const) {
    expect(contract.name).toBe(name);
    expect(contract.input.parse(input)).toEqual(input);
  }
});

it("parses both sound outcomes", () => {
  const sound = { ok: true, base64: "AA==", mimeType: "audio/wav" };
  expect(loadSoundRpc.output.parse(sound)).toEqual(sound);
  expect(loadSoundRpc.output.parse({ ok: false, error: "not-found" })).toEqual({ ok: false, error: "not-found" });
});

it("parses both floating outcomes and rejects a failure without a reason", () => {
  expect(claimWindowRpc.output.parse({ ok: true })).toEqual({ ok: true });
  expect(showFloatingRpc.output.parse({ ok: false, reason: "no-window" })).toEqual({ ok: false, reason: "no-window" });
  expect(claimWindowRpc.output.safeParse({ ok: false }).success).toBe(false);
  expect(showFloatingRpc.output.safeParse({ ok: false, reason: "mystery" }).success).toBe(false);
});

it("parses agent, workspace and missing targets and rejects a target without a type", () => {
  const agent = { type: "agent", hostId: "h", agentId: "a", workspaceId: null };
  const workspace = { type: "workspace", hostId: "h", workspaceId: "w" };
  for (const target of [agent, workspace, null]) {
    expect(FloatingClickSchema.parse({ cardId: "c", target })).toEqual({ cardId: "c", target });
  }
  expect(FloatingClickSchema.safeParse({ cardId: "c", target: { hostId: "h", agentId: "a", workspaceId: null } }).success).toBe(false);
  expect(FloatingClickSchema.safeParse({ cardId: "c", target: { type: "workspace", hostId: "h", workspaceId: "" } }).success).toBe(false);
});

it("defines the election contracts", () => {
  expect(presenceSubscription.name).toBe("alerts.presence");
  expect(reportClientRpc.name).toBe("alerts.report-client");
  expect(electAlertRpc.name).toBe("alerts.elect");
  expect(presenceSubscription.event.parse({ key: "k1" })).toEqual({ key: "k1" });
  expect(presenceSubscription.event.parse({})).toEqual({});
  expect(() => presenceSubscription.event.parse({ key: "" })).toThrow();
  expect(reportClientRpc.input.parse({ clientId: "c", used: false, hostIds: [] })).toEqual({ clientId: "c", used: false, hostIds: [] });
  expect(reportClientRpc.input.safeParse({ clientId: "", used: false, hostIds: [] }).success).toBe(false);
  expect(electAlertRpc.input.safeParse({ clientId: "c", hostId: "" }).success).toBe(false);
  expect(electAlertRpc.input.parse({ clientId: "c", hostId: "h" })).toEqual({ clientId: "c", hostId: "h" });
});

it("reports the plugin server's daemon id, or null when it cannot be read", () => {
  expect(daemonIdRpc.name).toBe("alerts.daemon-id");
  expect(daemonIdRpc.input.parse({})).toEqual({});
  expect(daemonIdRpc.output.parse({ serverId: "srv_abc" })).toEqual({ serverId: "srv_abc" });
  expect(daemonIdRpc.output.parse({ serverId: null })).toEqual({ serverId: null });
  expect(daemonIdRpc.output.safeParse({ serverId: "" }).success).toBe(false);
  expect(daemonIdRpc.output.safeParse({}).success).toBe(false);
});
