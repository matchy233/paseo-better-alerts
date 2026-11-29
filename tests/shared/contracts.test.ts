import { expect, it } from "vitest";
import { claimWindowRpc, floatingClicksSubscription, loadSoundRpc, showFloatingRpc } from "../../shared/contracts";

it("defines all alert names and parses the inputs, including a test card with no target", () => {
  const clientId = "client";
  const card = { id: "sample", kind: "completion", badge: "Completed", title: "", body: "", hostLabel: "", target: null };
  const theme = { surface: "", border: "", foreground: "", foregroundMuted: "", accent: "" };
  const show = { clientId, card, theme, corner: "bottom-right", durationMs: 6000, maxCards: 4 };
  for (const [contract, name, input] of [
    [claimWindowRpc, "alerts.claim-window", { clientId, token: "test-token" }],
    [showFloatingRpc, "alerts.show-floating", show],
    [floatingClicksSubscription, "alerts.floating-clicks", { clientId }],
    [loadSoundRpc, "alerts.load-sound", { path: "sound.wav" }],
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
