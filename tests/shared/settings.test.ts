import { describe, expect, it } from "vitest";
import { ALERT_KINDS, AlertSettingsSchema, stampSettings } from "../../shared/settings";

describe("alert settings", () => {
  it("fills defaults for empty and legacy stored payloads", () => {
    const defaults = AlertSettingsSchema.parse({});
    expect(defaults).toMatchObject({
      mode: "visual-and-sound",
      muted: false,
      floatingEnabled: true,
      idleTimeoutMinutes: 0,
      updatedAt: 0,
      events: {
        needsInput: { enabled: true, soundPath: "" },
        question: { enabled: true, soundPath: "" },
        planReady: { enabled: true, soundPath: "" },
        error: { enabled: true, soundPath: "" },
        completion: { enabled: false, soundPath: "" },
        terminalNeedsInput: { enabled: true, soundPath: "" },
        terminalFinished: { enabled: false, soundPath: "" },
      },
    });
    expect(ALERT_KINDS).toEqual([
      "needsInput",
      "question",
      "planReady",
      "error",
      "completion",
      "terminalNeedsInput",
      "terminalFinished",
    ]);

    const legacy = AlertSettingsSchema.parse({
      mode: "sound",
      events: {
        completion: { enabled: true, soundPath: "done.wav" },
        needsInput: { enabled: false, soundPath: "ask.wav" },
        error: { enabled: false, soundPath: "e.wav" },
      },
    });
    expect(legacy.updatedAt).toBe(0);
    expect(legacy.events.completion).toEqual({ enabled: true, soundPath: "done.wav" });
    expect(legacy.events.needsInput).toEqual({ enabled: false, soundPath: "ask.wav" });
    expect(legacy.events.question).toEqual({ enabled: false, soundPath: "ask.wav" });
    expect(legacy.events.planReady).toEqual({ enabled: false, soundPath: "ask.wav" });
    expect(legacy.events.terminalNeedsInput.enabled).toBe(true);
    expect(legacy.events.terminalFinished.enabled).toBe(false);
  });

  it("rejects invalid settings values", () => {
    for (const input of [
      { mode: "unknown" },
      { floatingCorner: "left" },
      { autoDismissSeconds: 5 },
      { maxStackedCards: 7 },
      { idleTimeoutMinutes: 2 },
      { updatedAt: -1 },
      { updatedAt: 1.5 },
    ]) {
      expect(AlertSettingsSchema.safeParse(input).success).toBe(false);
    }
  });

  it("stamps monotonic updatedAt even when the local clock lags behind a synced timestamp", () => {
    const base = AlertSettingsSchema.parse({ muted: false, updatedAt: 5000 });
    expect(stampSettings(base, { muted: true }, 9000)).toMatchObject({ muted: true, updatedAt: 9000 });
    expect(stampSettings(base, { muted: true }, 4000)).toMatchObject({ muted: true, updatedAt: 5001 });
    expect(AlertSettingsSchema.safeParse(stampSettings(base, { muted: true }, 9000.7)).success).toBe(true);
  });
});
