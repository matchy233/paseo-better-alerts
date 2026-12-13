import { ALERT_GLYPH, type FloatingTheme } from "../shared/alerts";
import {
  claimWindowRpc, type FloatingClick, type FloatingOutcome, type ShowFloatingInput,
} from "../shared/contracts";
import type { RpcInput } from "@getpaseo/plugin";
import { createClickHub } from "./floating/click-hub";
import type { FloatingDriver } from "./floating/driver";
import { toWpfFontFamily } from "./floating/protocol";
import type { ClientId } from "../shared/ids";

function helperTheme(theme: FloatingTheme, toColor: FloatingDriver["toColor"]): FloatingTheme | null {
  const surface = toColor(theme.surface);
  const border = toColor(theme.border);
  const foreground = toColor(theme.foreground);
  const foregroundMuted = toColor(theme.foregroundMuted);
  const accent = toColor(theme.accent);
  return surface && border && foreground && foregroundMuted && accent
    ? { surface, border, foreground, foregroundMuted, accent }
    : null;
}

export function createAlertHandlers(driver: FloatingDriver) {
  const hub = createClickHub(driver);
  return {
    async claim({ clientId, token, desktopDaemonId }: RpcInput<typeof claimWindowRpc>): Promise<FloatingOutcome> {
      if (!driver.supported) return { ok: false, reason: "unsupported-platform" };
      const result = await driver.capture({ token, desktopDaemonId });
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
      const colors = helperTheme(theme, driver.toColor);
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
