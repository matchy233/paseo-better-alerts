import { expect, it } from "vitest";
import { planAlert, sameComposer } from "../../../client/runtime/routing";
import { ALERT_KINDS, AlertSettingsSchema, type AlertSettings } from "../../../shared/settings";

const source = { provider: null, projectId: null, subagent: false };
const context = { windowFocused: false, agentFocused: false, floatingReady: true, systemNotificationReady: true, source };
const settings = AlertSettingsSchema.parse({});
const plan = (patch: Partial<AlertSettings> = {}, state: Partial<typeof context> = {}) =>
  planAlert({ ...settings, ...patch }, "needsInput", { ...context, ...state });

it("routes each alert mode and per-event switch", () => {
  expect(plan({ mode: "off" })).toEqual({ sound: null, visual: "none" });
  expect(plan({ mode: "sound" })).toEqual({ sound: "", visual: "none" });
  expect(plan({ mode: "visual" })).toEqual({ sound: null, visual: "floating" });
  expect(plan({ mode: "visual-and-sound" })).toEqual({ sound: "", visual: "floating" });

  for (const kind of ALERT_KINDS) {
    const on = { ...settings, events: { ...settings.events, [kind]: { enabled: true, soundPath: "" } } };
    const off = { ...settings, events: { ...settings.events, [kind]: { enabled: false, soundPath: "" } } };
    expect(planAlert(on, kind, context)).toEqual({ sound: "", visual: "floating" });
    expect(planAlert(off, kind, context)).toEqual({ sound: null, visual: "none" });
  }
});

it("honors mute, focus suppression, background surface selection, and toast fallback", () => {
  const suppressed = { sound: null, visual: "none" };
  expect(plan({ muted: true })).toEqual(suppressed);
  expect(plan({}, { windowFocused: true, agentFocused: true })).toEqual(suppressed);
  expect(plan({ suppressWhenAgentFocused: false }, { windowFocused: true, agentFocused: true })).toEqual({ sound: "", visual: "toast" });
  expect(plan({}, { windowFocused: true })).toEqual({ sound: "", visual: "toast" });
  expect(plan({ backgroundSurface: "in-app" })).toEqual({ sound: "", visual: "toast" });
  expect(plan({ backgroundSurface: "system" })).toEqual({ sound: "", visual: "system" });
  expect(plan({ backgroundSurface: "system" }, { windowFocused: true })).toEqual({ sound: "", visual: "toast" });
  expect(plan({ backgroundSurface: "system" }, { systemNotificationReady: false })).toEqual({ sound: "", visual: "toast" });
  expect(plan({}, { floatingReady: false })).toEqual({ sound: "", visual: "toast" });
});

it("compares actual composer handles, not missing selectors", () => {
  const handle = {};
  expect(sameComposer([], [])).toBe(false);
  expect(sameComposer([handle], [{}])).toBe(false);
  expect(sameComposer([handle], [handle])).toBe(true);
});
