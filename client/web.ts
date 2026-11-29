import { Platform } from "react-native";
import type { ToastCardRequest } from "../shared/runtime";

// This plugin typechecks without the DOM library. Declare only what this module uses.
interface DomElement {
  textContent: string | null;
  appendChild(child: DomElement): void;
  remove(): void;
}
declare const document: {
  title: string;
  visibilityState: string;
  body: DomElement;
  hasFocus(): boolean;
  createElement(tag: string): DomElement;
};
declare const window: { paseoDesktop?: { platform?: string } };

const isWeb = () => Platform.OS === "web";

export function desktopPlatform(): string | null {
  if (!isWeb()) return null;
  return window.paseoDesktop?.platform ?? null;
}

export function isWindowFocused(): boolean {
  if (!isWeb()) return true;
  return document.visibilityState === "visible" && document.hasFocus();
}

export function markWindowTitle(token: string): () => void {
  if (!isWeb()) return () => {};
  const original = document.title;
  const marked = `${original} ${token}`;
  document.title = marked;
  return () => {
    if (document.title === marked) document.title = original;
  };
}

let container: DomElement | null = null;

export function showToastCard(request: ToastCardRequest): boolean {
  if (!isWeb()) return false;
  if (!container) {
    container = document.createElement("div");
    document.body.appendChild(container);
  }
  const card = document.createElement("div");
  card.textContent = `${request.card.badge}: ${request.card.title} ${request.card.body}`;
  container.appendChild(card);
  return true;
}

export function clearToastCards(): void {
  if (!isWeb()) return;
  container?.remove();
  container = null;
}
