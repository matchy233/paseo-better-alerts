import { Platform } from "react-native";
import { z } from "zod";
import { ALERT_GLYPH, type FloatingTheme } from "../shared/alerts";
import { toCssFontFamily } from "../shared/font";
import { DaemonServerIdSchema, type DaemonServerId } from "../shared/ids";
import type { SystemNotificationFailure, SystemNotificationRequest, ToastCardRequest } from "./runtime/ports";
import type { CaptureToken } from "../shared/ids";

// This plugin typechecks without the DOM library. Declare only what this module uses.
interface DomEvent {
  key?: string;
  stopPropagation(): void;
}
type Listener = (event: DomEvent) => void;
interface DomEventTarget {
  addEventListener(type: string, listener: Listener, capture?: boolean): void;
  removeEventListener(type: string, listener: Listener, capture?: boolean): void;
}
interface DomAnimation {
  onfinish: (() => void) | null;
  play(): void;
  pause(): void;
  cancel(): void;
}
interface DomElement extends DomEventTarget {
  textContent: string | null;
  style: Record<string, string>;
  firstChild: DomElement | null;
  setAttribute(name: string, value: string): void;
  appendChild(child: DomElement): void;
  insertBefore(child: DomElement, reference: DomElement | null): void;
  remove(): void;
  animate(
    keyframes: Record<string, string>[],
    options: { duration: number; easing: string; fill?: string },
  ): DomAnimation;
}
interface DomCssStyle {
  fontFamily?: string;
  getPropertyValue?(name: string): string;
}
declare const document: DomEventTarget & {
  title: string;
  visibilityState: string;
  body: DomElement;
  documentElement?: DomElement;
  querySelector?(selectors: string): DomElement | null;
  hasFocus(): boolean;
  createElement(tag: string): DomElement;
};
interface DomNotification {
  onclick: (() => void) | null;
  onshow: (() => void) | null;
  onerror: (() => void) | null;
  close(): void;
}
interface DomNotificationConstructor {
  readonly permission: string;
  requestPermission(): Promise<string>;
  new (title: string, options?: { body?: string; silent?: boolean; tag?: string }): DomNotification;
}
declare const Notification: DomNotificationConstructor | undefined;
declare const navigator: { platform?: string; userAgent?: string; userAgentData?: { platform?: string } } | undefined;
declare const window: DomEventTarget & {
  paseoDesktop?: { platform?: string; invoke?(command: string): Promise<unknown> };
  matchMedia(query: string): { matches: boolean };
  getComputedStyle?(element: DomElement): DomCssStyle;
  focus?(): void;
};

export const isWeb = () => Platform.OS === "web";

function computedUiFont(root: DomElement | undefined): string {
  return root ? (window.getComputedStyle?.(root).getPropertyValue?.("--paseo-ui-font") ?? "").trim() : "";
}

function mountedUiFont(): string {
  const node =
    document.querySelector?.("#root *:not([data-pmono]):not([data-pmono] *), #overlay-root *:not([data-pmono]):not([data-pmono] *)") ??
    null;
  const font = node ? (window.getComputedStyle?.(node).fontFamily ?? "").trim() : "";
  return /^["']?Times New Roman["']?$/i.test(font) ? "" : font;
}

export function hostFontFamily(): string | null {
  if (!isWeb() || !window.getComputedStyle) return null;
  return computedUiFont(document.documentElement) || mountedUiFont() || null;
}

export function desktopPlatform(): string | null {
  if (!isWeb()) return null;
  return window.paseoDesktop?.platform ?? null;
}

export function osPlatform(): string | null {
  if (!isWeb()) return null;
  const desktop = desktopPlatform();
  if (desktop) return desktop;
  const raw =
    (typeof navigator !== "undefined"
      ? navigator.userAgentData?.platform || navigator.platform || navigator.userAgent
      : "") ?? "";
  if (/mac/i.test(raw)) return "darwin";
  if (/win/i.test(raw)) return "win32";
  if (/linux/i.test(raw)) return "linux";
  return null;
}

export const SYSTEM_NOTIFICATION_SETTLE_MS = 250;

export function systemNotificationsSupported(): boolean {
  return isWeb() && typeof Notification === "function";
}

export function requestSystemNotificationPermission(): void {
  if (!systemNotificationsSupported() || typeof Notification !== "function") return;
  if (Notification.permission !== "default") return;
  void Notification.requestPermission().catch(() => {});
}

async function resolveNotificationPermission(
  ctor: DomNotificationConstructor,
  requestPermission: boolean,
  signal?: AbortSignal,
): Promise<string | null> {
  if (signal?.aborted) return null;
  if (ctor.permission !== "default") return ctor.permission;
  if (!requestPermission) return "default";
  return await new Promise<string | null>((resolve) => {
    const onAbort = () => resolve(null);
    signal?.addEventListener("abort", onAbort, { once: true });
    ctor.requestPermission().then(
      (result) => {
        signal?.removeEventListener("abort", onAbort);
        resolve(signal?.aborted ? null : result);
      },
      () => {
        signal?.removeEventListener("abort", onAbort);
        resolve(null);
      },
    );
  });
}

export async function showSystemNotification(
  request: SystemNotificationRequest,
): Promise<SystemNotificationFailure | null> {
  if (!systemNotificationsSupported() || typeof Notification !== "function") return "notifications-unsupported";
  const { card, onPress, onError, requestPermission = false, signal } = request;
  const permission = await resolveNotificationPermission(Notification, requestPermission, signal);
  if (permission === null) return "notifications-failed";
  if (permission !== "granted") return "notifications-denied";
  if (signal?.aborted) return "notifications-failed";
  const subtitle = card.hostLabel ? `${card.badge} · ${card.hostLabel}` : card.badge;
  const body = card.body ? `${subtitle}\n${card.body}` : subtitle;
  let notification: DomNotification;
  try {
    notification = new Notification(card.title, { body, silent: true, tag: card.id });
  } catch {
    return "notifications-failed";
  }
  notification.onclick = () => {
    if (signal?.aborted) return;
    window.focus?.();
    notification.close();
    onPress();
  };
  return await new Promise<SystemNotificationFailure | null>((resolve) => {
    let settled = false;
    const finish = (failure: SystemNotificationFailure | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      resolve(failure);
    };
    const onAbort = () => {
      try {
        notification.close();
      } catch {}
      finish("notifications-failed");
    };
    const timer = setTimeout(() => finish(null), SYSTEM_NOTIFICATION_SETTLE_MS);
    signal?.addEventListener("abort", onAbort, { once: true });
    notification.onshow = () => finish(null);
    notification.onerror = () => {
      if (!settled) {
        finish("notifications-failed");
        return;
      }
      if (!signal?.aborted) onError?.();
    };
  });
}

const DesktopDaemonStatusSchema = z.object({ serverId: DaemonServerIdSchema });

export async function desktopDaemonServerId(): Promise<DaemonServerId | null> {
  if (!isWeb()) return null;
  try {
    const status = await window.paseoDesktop?.invoke?.("desktop_daemon_status");
    const parsed = DesktopDaemonStatusSchema.safeParse(status);
    return parsed.success ? parsed.data.serverId : null;
  } catch {
    return null;
  }
}

export async function systemIdleMs(): Promise<number | null> {
  if (!isWeb()) return null;
  try {
    const value = await window.paseoDesktop?.invoke?.("desktop_get_system_idle_time");
    return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : null;
  } catch {
    return null;
  }
}

export function isWindowFocused(): boolean {
  if (!isWeb()) return true;
  return document.visibilityState === "visible" && document.hasFocus();
}

const USE_EVENTS = ["focus", "pointerdown", "keydown"];

export function onWindowUse(listener: () => void): () => void {
  if (!isWeb()) return () => {};
  const notify = () => {
    if (isWindowFocused()) listener();
  };
  for (const type of USE_EVENTS) window.addEventListener(type, notify, true);
  document.addEventListener("visibilitychange", notify);
  return () => {
    for (const type of USE_EVENTS) window.removeEventListener(type, notify, true);
    document.removeEventListener("visibilitychange", notify);
  };
}

export function markWindowTitle(token: CaptureToken): () => void {
  if (!isWeb()) return () => {};
  const mark = ` ${token}`;
  document.title += mark;
  return () => {
    const restored = document.title.replace(mark, "");
    if (restored !== document.title) document.title = restored;
  };
}

const FALLBACK_FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const ENTER_MS = 180;
const EXIT_MS = 150;

const mix = (color: string, percent: number) => `color-mix(in srgb, ${color} ${percent}%, transparent)`;

function element(tag: string, style: Record<string, string>, text?: string): DomElement {
  const node = document.createElement(tag);
  Object.assign(node.style, style);
  if (text !== undefined) node.textContent = text;
  return node;
}

interface LiveCard {
  dismiss(): void;
  sync(): void;
}

let container: DomElement | null = null;
let cards: LiveCard[] = [];
const syncAll: Listener = () => {
  for (const card of cards) card.sync();
};

function reducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function mountContainer(corner: ToastCardRequest["corner"]): DomElement {
  if (!container) {
    container = element("div", {
      position: "fixed",
      right: "16px",
      zIndex: "2147483000",
      display: "flex",
      gap: "8px",
      width: "360px",
      maxWidth: "calc(100vw - 32px)",
      pointerEvents: "none",
    });
    container.setAttribute("role", "region");
    container.setAttribute("aria-label", "Alerts");
    container.setAttribute("aria-live", "polite");
    document.body.appendChild(container);
    window.addEventListener("focus", syncAll);
    window.addEventListener("blur", syncAll);
    document.addEventListener("visibilitychange", syncAll);
  }
  const top = corner === "top-right";
  Object.assign(container.style, {
    top: top ? "16px" : "auto",
    bottom: top ? "auto" : "16px",
    flexDirection: top ? "column" : "column-reverse",
  });
  return container;
}

function buildCard(request: ToastCardRequest, theme: FloatingTheme) {
  const { card } = request;
  const fontFamily = toCssFontFamily([request.fontFamily, FALLBACK_FONT]);
  const root = element("div", {
    position: "relative",
    display: "flex",
    alignItems: "center",
    gap: "12px",
    padding: "10px 10px 12px 12px",
    borderRadius: "8px",
    border: `1px solid ${mix(theme.accent, 55)}`,
    background: mix(theme.surface, 78),
    backdropFilter: "blur(20px) saturate(160%)",
    webkitBackdropFilter: "blur(20px) saturate(160%)",
    color: theme.foreground,
    boxShadow: `0 8px 24px ${mix(theme.foreground, 14)}, 0 1px 3px ${mix(theme.foreground, 10)}`,
    fontFamily,
    overflow: "hidden",
    cursor: card.target ? "pointer" : "default",
    pointerEvents: "auto",
    transition: "border-color 150ms ease-out",
  });
  root.setAttribute("role", "status");
  if (card.target) {
    root.setAttribute("tabindex", "0");
    root.setAttribute(
      "aria-label",
      `${card.target.type === "workspace" ? "Open workspace" : "Open agent"}. ${card.badge}: ${card.title}`,
    );
  }
  root.appendChild(
    element(
      "div",
      {
        flex: "0 0 32px",
        height: "32px",
        borderRadius: "16px",
        background: theme.accent,
        color: theme.surface,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        fontSize: "15px",
        fontWeight: "700",
        lineHeight: "1",
      },
      ALERT_GLYPH[card.kind],
    ),
  );

  const line = { fontSize: "13px", lineHeight: "17px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };
  const text = element("div", { flex: "1 1 auto", minWidth: "0", display: "flex", flexDirection: "column" });
  text.appendChild(element("div", { ...line, fontWeight: "600" }, card.title));
  const status = element("div", { ...line, fontWeight: "600" });
  status.appendChild(element("span", { color: theme.accent }, card.badge));
  if (card.hostLabel) status.appendChild(element("span", {}, ` · ${card.hostLabel}`));
  text.appendChild(status);
  if (card.body) {
    text.appendChild(
      element(
        "div",
        {
          fontSize: "13px",
          lineHeight: "17px",
          display: "-webkit-box",
          webkitBoxOrient: "vertical",
          webkitLineClamp: "2",
          overflow: "hidden",
          overflowWrap: "anywhere",
        },
        card.body,
      ),
    );
  }
  root.appendChild(text);

  const close = element(
    "button",
    {
      flex: "0 0 24px",
      height: "24px",
      alignSelf: "flex-start",
      padding: "0",
      border: "none",
      borderRadius: "6px",
      background: "transparent",
      color: theme.foregroundMuted,
      fontFamily: "inherit",
      fontSize: "16px",
      lineHeight: "1",
      cursor: "pointer",
    },
    "×",
  );
  close.setAttribute("type", "button");
  close.setAttribute("aria-label", "Dismiss alert");
  close.addEventListener("pointerenter", () => {
    close.style.background = mix(theme.foreground, 10);
    close.style.color = theme.foreground;
  });
  close.addEventListener("pointerleave", () => {
    close.style.background = "transparent";
    close.style.color = theme.foregroundMuted;
  });
  root.appendChild(close);

  const progress = element("div", {
    position: "absolute",
    left: "0",
    right: "0",
    bottom: "0",
    height: "2px",
    background: mix(theme.accent, 70),
    transformOrigin: "left center",
  });
  root.appendChild(progress);
  return { root, close, progress };
}

function onActivate(target: DomElement, activate: () => void): void {
  target.addEventListener("click", activate);
  target.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") activate();
  });
}

function enter(root: DomElement): void {
  root.animate(
    [
      { opacity: "0", transform: "translateY(8px) scale(0.98)" },
      { opacity: "1", transform: "translateY(0) scale(1)" },
    ],
    { duration: ENTER_MS, easing: "ease-out" },
  );
}

function leave(root: DomElement, animated: boolean): void {
  if (!animated) return root.remove();
  root.style.pointerEvents = "none";
  root.animate(
    [
      { opacity: "1", transform: "translateX(0)" },
      { opacity: "0", transform: "translateX(12px)" },
    ],
    { duration: EXIT_MS, easing: "ease-in", fill: "forwards" },
  ).onfinish = () => root.remove();
}

export function showToastCard(request: ToastCardRequest): boolean {
  if (!isWeb()) return false;
  const { theme, durationMs, maxCards, onPress } = request;
  const parent = mountContainer(request.corner);
  const { root, close, progress } = buildCard(request, theme);
  const animated = !reducedMotion();
  const countdown = progress.animate([{ transform: "scaleX(1)" }, { transform: "scaleX(0)" }], {
    duration: durationMs,
    easing: "linear",
    fill: "forwards",
  });
  let hovered = false;
  let gone = false;

  const live: LiveCard = {
    sync() {
      if (!gone && isWindowFocused() && !hovered) countdown.play();
      else countdown.pause();
    },
    dismiss() {
      if (gone) return;
      gone = true;
      cards = cards.filter((entry) => entry !== live);
      countdown.cancel();
      leave(root, animated);
    },
  };

  countdown.onfinish = () => live.dismiss();
  const hover = (next: boolean) => {
    hovered = next;
    root.style.borderColor = next ? theme.accent : mix(theme.accent, 55);
    live.sync();
  };
  root.addEventListener("pointerenter", () => hover(true));
  root.addEventListener("pointerleave", () => hover(false));
  const press = () => {
    live.dismiss();
    onPress();
  };
  onActivate(root, press);
  close.addEventListener("keydown", (event) => event.stopPropagation());
  close.addEventListener("click", (event) => {
    event.stopPropagation();
    live.dismiss();
  });

  parent.insertBefore(root, parent.firstChild);
  cards.push(live);
  while (cards.length > maxCards) cards[0]?.dismiss();
  if (animated) enter(root);
  live.sync();
  return true;
}

export function clearToastCards(): void {
  if (!isWeb()) return;
  window.removeEventListener("focus", syncAll);
  window.removeEventListener("blur", syncAll);
  document.removeEventListener("visibilitychange", syncAll);
  container?.remove();
  container = null;
  cards = [];
}
