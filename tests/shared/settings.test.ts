import { describe, expect, it } from "vitest";
import { ALERT_KINDS, AlertSettingsSchema, AUTO_DISMISS_SECONDS_OPTIONS, MAX_STACKED_CARDS_OPTIONS } from "../../shared/settings";

describe("alert settings", () => {
  it("fills every default even when the events object is missing", () => {
    const event = { enabled: true, soundPath: "" };
    expect(AlertSettingsSchema.parse({})).toEqual({
      mode: "visual-and-sound", muted: false, floatingEnabled: true, floatingCorner: "bottom-right",
      autoDismissSeconds: 6, maxStackedCards: 4, suppressWhenAgentFocused: true,
      events: {
        needsInput: event, error: event, completion: event,
        terminalNeedsInput: event, terminalFinished: { ...event, enabled: false },
      },
    });
  });

  it("keeps supplied values and fills missing event fields", () => {
    const settings = AlertSettingsSchema.parse({ mode: "sound", events: { error: { soundPath: "error.wav" } } });
    expect(settings.mode).toBe("sound");
    expect(settings.events.error).toEqual({ enabled: true, soundPath: "error.wav" });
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
