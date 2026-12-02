import { describe, expect, it } from "vitest";
import { ALERT_KINDS, AlertSettingsSchema, AUTO_DISMISS_SECONDS_OPTIONS, MAX_STACKED_CARDS_OPTIONS } from "../../shared/settings";

describe("alert settings", () => {
  it("fills every default even when the events object is missing", () => {
    const event = { enabled: true, soundPath: "" };
    expect(AlertSettingsSchema.parse({})).toEqual({
      mode: "visual-and-sound", muted: false, floatingEnabled: true, floatingCorner: "bottom-right",
      fontFamily: "", autoDismissSeconds: 6, maxStackedCards: 4, suppressWhenAgentFocused: true,
      includeSubagents: true, providerRules: {}, projectRules: {},
      events: {
        needsInput: event, error: event, completion: { ...event, enabled: false },
        terminalNeedsInput: event, terminalFinished: { ...event, enabled: false },
      },
    });
  });

  it("keeps supplied values and fills missing event fields", () => {
    const settings = AlertSettingsSchema.parse({ mode: "sound", events: { error: { soundPath: "error.wav" } } });
    expect(settings.mode).toBe("sound");
    expect(settings.events.error).toEqual({ enabled: true, soundPath: "error.wav" });
  });

  it("keeps the values a previous release stored and fills the terminal kinds", () => {
    const stored = (completion: boolean) => ({
      mode: "sound",
      events: {
        completion: { enabled: completion, soundPath: "done.wav" },
        needsInput: { enabled: true, soundPath: "" },
        error: { enabled: false, soundPath: "e.wav" },
      },
    });
    for (const completion of [true, false]) {
      expect(AlertSettingsSchema.parse(stored(completion)).events).toEqual({
        completion: { enabled: completion, soundPath: "done.wav" },
        needsInput: { enabled: true, soundPath: "" },
        error: { enabled: false, soundPath: "e.wav" },
        terminalNeedsInput: { enabled: true, soundPath: "" },
        terminalFinished: { enabled: false, soundPath: "" },
      });
    }
  });

  it("turns finished-turn alerts off when only a sound path is stored", () => {
    const settings = AlertSettingsSchema.parse({ events: { completion: { soundPath: "x" } } });
    expect(settings.events.completion).toEqual({ enabled: false, soundPath: "x" });
  });

  it("lists the five kinds in Paseo's order", () => {
    expect(ALERT_KINDS).toEqual(["needsInput", "error", "completion", "terminalNeedsInput", "terminalFinished"]);
  });

  it.each([{ mode: "unknown" }, { floatingCorner: "left" }, { autoDismissSeconds: 5 }, { maxStackedCards: 7 }])(
    "rejects invalid settings %j", (input) => expect(AlertSettingsSchema.safeParse(input).success).toBe(false),
  );

  it("accepts every time and stack option", () => {
    for (const autoDismissSeconds of AUTO_DISMISS_SECONDS_OPTIONS) {
      for (const maxStackedCards of MAX_STACKED_CARDS_OPTIONS) {
        expect(AlertSettingsSchema.parse({ autoDismissSeconds, maxStackedCards })).toMatchObject({ autoDismissSeconds, maxStackedCards });
      }
    }
  });
});
