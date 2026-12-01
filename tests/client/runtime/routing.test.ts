import { expect, it } from "vitest";
import { planAlert, sameComposer } from "../../../client/runtime/routing";
import { ALERT_KINDS, AlertSettingsSchema, type AlertSettings } from "../../../shared/settings";

const source = { provider: null, projectId: null, subagent: false };
const context = { windowFocused: false, agentFocused: false, floatingReady: true, source };
const settings = AlertSettingsSchema.parse({});
function plan(patch: Partial<AlertSettings> = {}, state: Partial<typeof context> = {}) {
  return planAlert({ ...settings, ...patch }, "needsInput", { ...context, ...state });
}

it.each([
  ["off", null, "none"],
  ["sound", "", "none"],
  ["visual", null, "floating"],
  ["visual-and-sound", "", "floating"],
] as const)("routes %s mode", (mode, sound, visual) => {
  expect(plan({ mode })).toEqual({ sound, visual });
});

it("honors mute, per-event switches, and focus suppression", () => {
  const suppressed = { sound: null, visual: "none" };
  expect(plan({ muted: true })).toEqual(suppressed);
  expect(plan({ events: { ...settings.events, needsInput: { enabled: false, soundPath: "" } } })).toEqual(suppressed);
  expect(plan({}, { windowFocused: true, agentFocused: true })).toEqual(suppressed);
  expect(plan({}, { agentFocused: true })).toEqual({ sound: "", visual: "floating" });
  expect(plan({ suppressWhenAgentFocused: false }, { windowFocused: true, agentFocused: true })).toEqual({ sound: "", visual: "toast" });
});

it("routes to a toast when focused or floating is unavailable", () => {
  for (const outcome of [plan({}, { windowFocused: true }), plan({ floatingEnabled: false }), plan({}, { floatingReady: false })]) {
    expect(outcome).toEqual({ sound: "", visual: "toast" });
  }
});

it("compares actual composer handles, not missing selectors", () => {
  const handle = {};
  expect(sameComposer([], [])).toBe(false);
  expect(sameComposer([handle], [])).toBe(false);
  expect(sameComposer([handle], [{}])).toBe(false);
  expect(sameComposer([handle], [handle])).toBe(true);
});

it.each(ALERT_KINDS)("plans %s from its own switch", (kind) => {
  const on = { ...settings, events: { ...settings.events, [kind]: { enabled: true, soundPath: "" } } };
  const off = { ...settings, events: { ...settings.events, [kind]: { enabled: false, soundPath: "" } } };
  expect(planAlert(on, kind, context)).toEqual({ sound: "", visual: "floating" });
  expect(planAlert(off, kind, context)).toEqual({ sound: null, visual: "none" });
});
