import { ALERT_GLYPH, type FloatingTheme } from "../shared/alerts";
import {
  claimWindowRpc, type FloatingClick, type FloatingOutcome, type ShowFloatingInput,
} from "../shared/contracts";
import type { RpcInput } from "@getpaseo/plugin";
import { createClickHub } from "./floating/click-hub";
import type { FloatingDriver } from "./floating/driver";
import { toWpfColor, toWpfFontFamily } from "./floating/protocol";
import type { ClientId } from "../shared/ids";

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
    async claim({ clientId, token }: RpcInput<typeof claimWindowRpc>): Promise<FloatingOutcome> {
      if (!driver.supported) return { ok: false, reason: "unsupported-platform" };
      const result = await driver.capture(token);
      if (!result.ok) return { ok: false, reason: result.reason };
      hub.bindWindow(clientId, result.hwnd);
      return { ok: true };
    },

    async show(input: ShowFloatingInput): Promise<FloatingOutcome> {
      const { clientId, card, theme, corner, fontFamily, durationMs, maxCards } = input;
      if (!driver.supported) return { ok: false, reason: "unsupported-platform" };
      if (!hub.hasStream(clientId)) return { ok: false, reason: "no-click-stream" };
      const activate = hub.windowFor(clientId);
      if (!activate) return { ok: false, reason: "no-window" };
      const colors = wpfTheme(theme);
      if (!colors) return { ok: false, reason: "invalid-theme" };

      const { id: cardId, target, kind, badge, title, body, hostLabel } = card;
      const key = hub.route({ clientId, cardId, target });
      const shown = await driver.show({
        key, activate, colors, corner, fontFamily: toWpfFontFamily(fontFamily), durationMs, maxCards,
        badge, title, body, hostLabel, kind, glyph: ALERT_GLYPH[kind],
      });
      return hub.complete(key, shown) ? { ok: true } : { ok: false, reason: "helper-failed" };
    },

    subscribe({ clientId }: { clientId: ClientId }, context: { push: (click: FloatingClick) => Promise<void>; signal: AbortSignal }) {
      hub.attach(clientId, (click) => context.push(click), context.signal);
    },
  };
}
