import type { AlertKind, AlertSettings } from "./settings";

export interface AlertPlan {
  sound: boolean;
  visual: "none" | "toast" | "floating";
}

function alertsEnabled(settings: AlertSettings, kind: AlertKind): boolean {
  return !settings.muted && settings.mode !== "off" && settings.events[kind].enabled;
}

export function planAlert(
  settings: AlertSettings,
  kind: AlertKind,
  { windowFocused, agentFocused, floatingReady }: { windowFocused: boolean; agentFocused: boolean; floatingReady: boolean },
): AlertPlan {
  const { mode, suppressWhenAgentFocused, floatingEnabled } = settings;
  const suppressed = suppressWhenAgentFocused && windowFocused && agentFocused;
  if (!alertsEnabled(settings, kind) || suppressed) return { sound: false, visual: "none" };
  if (mode === "sound") return { sound: true, visual: "none" };
  const floating = !windowFocused && floatingEnabled && floatingReady;
  return { sound: mode === "visual-and-sound", visual: floating ? "floating" : "toast" };
}

export function sameComposer(focused: readonly unknown[], target: readonly unknown[]): boolean {
  return focused.length > 0 && focused[0] === target[0];
}
