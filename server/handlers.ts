import { ALERT_GLYPH, type FloatingTheme } from "../shared/alerts";
import {
  claimWindowRpc, type ClaimWindowResult, type FloatingClick, type ShowFloatingInput, type ShowFloatingResult,
} from "../shared/contracts";
import type { RpcInput } from "@getpaseo/plugin";
import { createClickHub } from "./floating/click-hub";
import type { FloatingDriver } from "./floating/driver";
import { toWpfColor } from "./floating/protocol";

function wpfTheme(theme: FloatingTheme): FloatingTheme | null {
  const surface = toWpfColor(theme.surface);
  const border = toWpfColor(theme.border);
  const foreground = toWpfColor(theme.foreground);
  const foregroundMuted = toWpfColor(theme.foregroundMuted);
  const accent = toWpfColor(theme.accent);
  return surface && border && foreground && foregroundMuted && accent
    ? { surface, border, foreground, foregroundMuted, accent }
    : null;
}

export function createAlertHandlers(driver: FloatingDriver) {
  const hub = createClickHub(driver);
  return {
    async claim({ clientId, token }: RpcInput<typeof claimWindowRpc>): Promise<ClaimWindowResult> {
      if (!driver.supported) return { claimed: false, reason: "unsupported-platform" };
      const result = await driver.capture(token);
      if (!result.ok) return { claimed: false, reason: result.reason };
      hub.handles.set(clientId, result.hwnd);
      return { claimed: true };
    },

    async show(input: ShowFloatingInput): Promise<ShowFloatingResult> {
      const { clientId, card, theme, corner, durationMs, maxCards } = input;
      if (!driver.supported) return { shown: false, reason: "unsupported-platform" };
      if (!hub.hasStream(clientId)) return { shown: false, reason: "no-click-stream" };
      const activate = hub.handles.get(clientId);
      if (!activate) return { shown: false, reason: "no-window" };
      const colors = wpfTheme(theme);
      if (!colors) return { shown: false, reason: "invalid-theme" };

      const { id: cardId, target, kind, badge, title, body, hostLabel } = card;
      const key = hub.route({ clientId, cardId, target });
      const shown = await driver.show({
        key, activate, colors, corner, durationMs, maxCards, badge, title, body, hostLabel, glyph: ALERT_GLYPH[kind],
      });
      return hub.complete(key, shown) ? { shown: true } : { shown: false, reason: "helper-failed" };
    },

    subscribe({ clientId }: { clientId: string }, context: { push: (click: FloatingClick) => Promise<void>; signal: AbortSignal }) {
      hub.attach(clientId, (click) => context.push(click), context.signal);
    },
  };
}
