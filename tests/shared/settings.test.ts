import { describe, expect, it } from "vitest";
import {
  ALERT_KINDS, AlertSettingsSchema, isLegacySettings, mergeLegacySettings, resolveCorner, stampSettings,
  toLegacyWireSettings, toWireSettings,
} from "../../shared/settings";

describe("alert settings", () => {
  it("fills defaults for empty and legacy stored payloads", () => {
    const defaults = AlertSettingsSchema.parse({});
    expect(defaults).toMatchObject({
      mode: "visual-and-sound",
      muted: false,
      backgroundSurface: "floating",
      floatingCorner: "system",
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
      floatingEnabled: false,
      floatingCorner: "bottom-right",
      events: {
        completion: { enabled: true, soundPath: "done.wav" },
        needsInput: { enabled: false, soundPath: "ask.wav" },
        error: { enabled: false, soundPath: "e.wav" },
      },
    });
    expect(legacy.updatedAt).toBe(0);
    expect(legacy.backgroundSurface).toBe("in-app");
    expect(legacy.floatingCorner).toBe("bottom-right");
    expect(legacy.events.completion).toEqual({ enabled: true, soundPath: "done.wav" });
    expect(legacy.events.needsInput).toEqual({ enabled: false, soundPath: "ask.wav" });
    expect(legacy.events.question).toEqual({ enabled: false, soundPath: "ask.wav" });
    expect(legacy.events.planReady).toEqual({ enabled: false, soundPath: "ask.wav" });
    expect(legacy.events.terminalNeedsInput.enabled).toBe(true);
    expect(legacy.events.terminalFinished.enabled).toBe(false);

    expect(AlertSettingsSchema.parse({ floatingEnabled: true }).backgroundSurface).toBe("floating");
    expect(AlertSettingsSchema.parse({ floatingEnabled: false, backgroundSurface: "system" }).backgroundSurface).toBe("system");
    const explicitSplit = AlertSettingsSchema.parse({
      events: {
        needsInput: { enabled: false, soundPath: "perm.wav" },
        question: { enabled: true, soundPath: "q.wav" },
        planReady: { enabled: true, soundPath: "plan.wav" },
      },
    });
    expect(explicitSplit.events.question).toEqual({ enabled: true, soundPath: "q.wav" });
    expect(explicitSplit.events.planReady).toEqual({ enabled: true, soundPath: "plan.wav" });
  });

  it("resolves system corner per display platform while preserving explicit corners", () => {
    expect(resolveCorner("system", "darwin")).toBe("top-right");
    expect(resolveCorner("system", "win32")).toBe("bottom-right");
    expect(resolveCorner("system", "linux")).toBe("bottom-right");
    expect(resolveCorner("system", null)).toBe("bottom-right");
    expect(resolveCorner("top-right", "win32")).toBe("top-right");
    expect(resolveCorner("bottom-right", "darwin")).toBe("bottom-right");
  });

  it("detects legacy stored shapes and serializes compatible current and legacy wire payloads", () => {
    const full = AlertSettingsSchema.parse({
      backgroundSurface: "system",
      floatingCorner: "system",
      idleTimeoutMinutes: 5,
      soundSource: "notification-sounds",
      providerRules: {
        claude: { name: "Claude", mode: "custom", soundPaths: { needsInput: "n.wav", question: "q.wav", planReady: "p.wav" } },
      },
      events: {
        ...AlertSettingsSchema.parse({}).events,
        question: { enabled: false, soundPath: "q.wav" },
        planReady: { enabled: true, soundPath: "p.wav" },
      },
    });
    expect(isLegacySettings(full)).toBe(false);
    expect(isLegacySettings({ floatingEnabled: false, events: { needsInput: { enabled: true, soundPath: "" } } })).toBe(true);
    expect(toWireSettings(full).floatingEnabled).toBe(false);
    expect(toWireSettings(AlertSettingsSchema.parse({ backgroundSurface: "floating" })).floatingEnabled).toBe(true);

    const legacyWire = toLegacyWireSettings(full, "top-right");
    expect(legacyWire.floatingEnabled).toBe(false);
    expect(legacyWire.floatingCorner).toBe("top-right");
    expect(legacyWire.providerRules.claude.soundPaths).toEqual({ needsInput: "n.wav" });

    const merged = mergeLegacySettings(full, {
      mode: "sound",
      muted: true,
      floatingEnabled: false,
      floatingCorner: "bottom-right",
      updatedAt: 2000,
      providerRules: { claude: { name: "Claude", mode: "custom", soundPaths: { needsInput: "n2.wav" } } },
      events: {
        needsInput: { enabled: true, soundPath: "" },
        error: { enabled: true, soundPath: "" },
        completion: { enabled: false, soundPath: "" },
        terminalNeedsInput: { enabled: true, soundPath: "" },
        terminalFinished: { enabled: false, soundPath: "" },
      },
    });
    expect(merged).toMatchObject({
      mode: "sound",
      muted: true,
      backgroundSurface: "system",
      idleTimeoutMinutes: 5,
      soundSource: "notification-sounds",
      updatedAt: 2000,
      events: expect.objectContaining({
        question: { enabled: false, soundPath: "q.wav" },
        planReady: { enabled: true, soundPath: "p.wav" },
      }),
    });
    expect(merged?.providerRules.claude.soundPaths).toEqual({
      needsInput: "n2.wav",
      question: "q.wav",
      planReady: "p.wav",
    });

    // Partial legacy snapshot with explicit question and only planReady missing marks only planReady as migrated.
    const partial = AlertSettingsSchema.parse({
      backgroundSurface: "system",
      floatingCorner: "top-right",
      idleTimeoutMinutes: 10,
      soundSource: "better-alerts",
      updatedAt: 2500,
      events: {
        needsInput: { enabled: true, soundPath: "" },
        question: { enabled: true, soundPath: "new-q.wav" },
        error: { enabled: true, soundPath: "" },
        completion: { enabled: false, soundPath: "" },
        terminalNeedsInput: { enabled: true, soundPath: "" },
        terminalFinished: { enabled: false, soundPath: "" },
      },
    });
    expect(partial.legacyFields).toEqual(["planReady", "rulePlanReady"]);
    const mergedPartial = mergeLegacySettings(full, partial);
    expect(mergedPartial).toMatchObject({
      backgroundSurface: "system",
      floatingCorner: "top-right",
      idleTimeoutMinutes: 10,
      events: expect.objectContaining({
        question: { enabled: true, soundPath: "new-q.wav" },
        planReady: { enabled: true, soundPath: "p.wav" },
      }),
    });
    expect(mergedPartial?.legacyFields).toBeUndefined();

    // Full pre-0.4.0 snapshot (7-key events, backgroundSurface, idleTimeoutMinutes, no soundSource) marks only legacySoundSource.
    const rawPreSoundSource = {
      backgroundSurface: "system",
      floatingCorner: "top-right",
      idleTimeoutMinutes: 10,
      updatedAt: 2600,
      events: {
        needsInput: { enabled: true, soundPath: "" },
        question: { enabled: true, soundPath: "" },
        planReady: { enabled: true, soundPath: "" },
        error: { enabled: true, soundPath: "" },
        completion: { enabled: false, soundPath: "" },
        terminalNeedsInput: { enabled: true, soundPath: "" },
        terminalFinished: { enabled: false, soundPath: "" },
      },
    };
    expect(isLegacySettings(rawPreSoundSource)).toBe(true);
    const preSoundSource = AlertSettingsSchema.parse(rawPreSoundSource);
    expect(preSoundSource.legacyFields).toBeUndefined();
    expect(preSoundSource.legacySoundSource).toBe(true);
    const mergedPreSoundSource = mergeLegacySettings(full, preSoundSource);
    expect(mergedPreSoundSource?.soundSource).toBe("notification-sounds");
    expect(mergedPreSoundSource?.legacyFields).toBeUndefined();
    expect(mergedPreSoundSource?.legacySoundSource).toBeUndefined();

    // Partially migrated pre-0.4.0 snapshot keeps its 7-value legacyFields untouched and sets legacySoundSource,
    // while an explicit soundSource with remaining legacyFields does not set legacySoundSource.
    const partialPreSoundSource = AlertSettingsSchema.parse({
      backgroundSurface: "floating",
      floatingCorner: "bottom-right",
      idleTimeoutMinutes: 0,
      legacyFields: ["idle", "question", "planReady"],
      updatedAt: 2700,
      events: AlertSettingsSchema.parse({}).events,
    });
    expect(partialPreSoundSource.legacyFields).toEqual(["idle", "question", "planReady"]);
    expect(partialPreSoundSource.legacySoundSource).toBe(true);
    const explicitSoundSourceWithLegacy = AlertSettingsSchema.parse({
      soundSource: "notification-sounds",
      legacyFields: ["idle"],
      events: AlertSettingsSchema.parse({}).events,
    });
    expect(explicitSoundSourceWithLegacy.legacyFields).toEqual(["idle"]);
    expect(explicitSoundSourceWithLegacy.legacySoundSource).toBeUndefined();
  });

  it("rejects invalid settings values", () => {
    for (const input of [
      { mode: "unknown" },
      { backgroundSurface: "banner" },
      { floatingCorner: "left" },
      { autoDismissSeconds: 5 },
      { maxStackedCards: 7 },
      { idleTimeoutMinutes: 2 },
      { soundSource: "other" },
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
