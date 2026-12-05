import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const platform = vi.hoisted(() => ({ OS: "web" }));
vi.mock("react-native", () => ({ Platform: platform }));

import { clearToastCards, hostFontFamily, showToastCard } from "../../client/web";
import { ALERT_GLYPH, type FloatingTheme } from "../../shared/alerts";
import { agentId, hostId } from "../ids";

interface FakeElement {
  tag: string;
  textContent: string | null;
  style: Record<string, string>;
  attributes: Record<string, string>;
  children: FakeElement[];
  firstChild: FakeElement | null;
  setAttribute(name: string, value: string): void;
  appendChild(child: FakeElement): void;
  insertBefore(child: FakeElement, reference: FakeElement | null): void;
  removed: boolean;
  animations: FakeAnimation[];
  listeners: Record<string, ((event: FakeEvent) => void)[]>;
  remove(): void;
  animate(): FakeAnimation;
  addEventListener(type: string, listener: (event: FakeEvent) => void): void;
  removeEventListener(): void;
  fire(type: string, event?: Partial<FakeEvent>): void;
}

interface FakeAnimation {
  onfinish: (() => void) | null;
  playing: boolean;
  play(): void;
  pause(): void;
  cancel(): void;
}

interface FakeEvent {
  key?: string;
  stopped: boolean;
  stopPropagation(): void;
}

function makeElement(tag: string): FakeElement {
  const node: FakeElement = {
    tag,
    textContent: null,
    style: {},
    attributes: {},
    children: [],
    firstChild: null,
    setAttribute(name, value) {
      node.attributes[name] = value;
    },
    appendChild(child) {
      node.children.push(child);
      node.firstChild = node.children[0] ?? null;
    },
    insertBefore(child, reference) {
      const index = reference ? node.children.indexOf(reference) : -1;
      if (index === -1) node.children.push(child);
      else node.children.splice(index, 0, child);
      node.firstChild = node.children[0] ?? null;
    },
    removed: false,
    animations: [],
    listeners: {},
    remove() {
      node.removed = true;
    },
    animate() {
      const animation: FakeAnimation = {
        onfinish: null,
        playing: true,
        play() { animation.playing = true; },
        pause() { animation.playing = false; },
        cancel() { animation.playing = false; },
      };
      node.animations.push(animation);
      return animation;
    },
    addEventListener(type, listener) {
      (node.listeners[type] ??= []).push(listener);
    },
    removeEventListener() {},
    fire(type, init = {}) {
      const event: FakeEvent = { stopped: false, ...init, stopPropagation() { event.stopped = true; } };
      for (const listener of node.listeners[type] ?? []) {
        listener(event);
        if (event.stopped) break;
      }
    },
  };
  return node;
}

const theme: FloatingTheme = {
  surface: "#111111",
  border: "#333333",
  foreground: "#eeeeee",
  foregroundMuted: "#aaaaaa",
  accent: "#44cc66",
};

function setupDom(options: {
  paseoUiFont?: string;
  bodyFont?: string;
  mountedFont?: string;
  reducedMotion?: boolean;
  focused?: boolean;
} = {}) {
  const body = makeElement("body");
  const documentElement = makeElement("html");
  const mounted = options.mountedFont !== undefined ? makeElement("div") : null;
  const styles = new Map<FakeElement, { fontFamily?: string; getPropertyValue?(name: string): string }>([
    [body, { fontFamily: options.bodyFont ?? "Times New Roman" }],
    [
      documentElement,
      {
        fontFamily: "",
        getPropertyValue: (name: string) => (name === "--paseo-ui-font" ? options.paseoUiFont ?? "" : ""),
      },
    ],
  ]);
  if (mounted) styles.set(mounted, { fontFamily: options.mountedFont });

  vi.stubGlobal("document", {
    title: "Paseo",
    visibilityState: "visible",
    body,
    documentElement,
    hasFocus: () => options.focused ?? false,
    createElement: makeElement,
    querySelector: (selector: string) => {
      if (mounted && (selector.includes("#root") || selector.includes("#overlay-root"))) return mounted;
      return null;
    },
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
  vi.stubGlobal("window", {
    matchMedia: () => ({ matches: options.reducedMotion ?? false }),
    getComputedStyle: (element: FakeElement) => styles.get(element) ?? { fontFamily: "" },
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
  return { body };
}

beforeEach(() => {
  platform.OS = "web";
});

afterEach(() => {
  clearToastCards();
  vi.unstubAllGlobals();
});

describe("hostFontFamily", () => {
  it("reads --paseo-ui-font from documentElement instead of body Times New Roman", () => {
    setupDom({
      paseoUiFont: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
      bodyFont: "Times New Roman",
    });
    expect(hostFontFamily()).toBe("system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif");
  });

  it("inspects a mounted root descendant only when non-empty and not Times New Roman, otherwise returns null", () => {
    setupDom({ paseoUiFont: "", bodyFont: "Times New Roman", mountedFont: "Times New Roman" });
    expect(hostFontFamily()).toBeNull();

    setupDom({ paseoUiFont: "", bodyFont: "Times New Roman", mountedFont: '"Inter", sans-serif' });
    expect(hostFontFamily()).toBe('"Inter", sans-serif');

    setupDom({ paseoUiFont: "   ", bodyFont: "Times New Roman" });
    expect(hostFontFamily()).toBeNull();
  });

  it("returns null off web", () => {
    platform.OS = "ios";
    setupDom({ paseoUiFont: "Inter" });
    expect(hostFontFamily()).toBeNull();
  });
});

describe("showToastCard fontFamily", () => {
  it.each([
    ["M PLUS 1p", '"M PLUS 1p", system-ui, -apple-system, "Segoe UI", "Roboto", sans-serif'],
    ["M+ 1p", '"M+ 1p", system-ui, -apple-system, "Segoe UI", "Roboto", sans-serif'],
    ["0xProto", '"0xProto", system-ui, -apple-system, "Segoe UI", "Roboto", sans-serif'],
    ["MyFont (Regular)", '"MyFont (Regular)", system-ui, -apple-system, "Segoe UI", "Roboto", sans-serif'],
    ["Segoe UI,", '"Segoe UI", system-ui, -apple-system, "Roboto", sans-serif'],
    ['"Inter, Segoe UI', '"Segoe UI", system-ui, -apple-system, "Roboto", sans-serif'],
    ['"Foo\'s Font"', '"Foo\'s Font", system-ui, -apple-system, "Segoe UI", "Roboto", sans-serif'],
    ['"Noto Sans, CJK"', '"Noto Sans, CJK", system-ui, -apple-system, "Segoe UI", "Roboto", sans-serif'],
    ["inherit", 'system-ui, -apple-system, "Segoe UI", "Roboto", sans-serif'],
    ["", 'system-ui, -apple-system, "Segoe UI", "Roboto", sans-serif'],
  ])("formats %s into safe CSS font-family", (input, expected) => {
    const { body } = setupDom();
    const shown = showToastCard({
      card: {
        id: "1",
        kind: "completion",
        badge: "Done",
        title: "Task finished",
        body: input ? "Details" : "",
        hostLabel: "Local",
        target: input ? { type: "agent", hostId: hostId("h"), agentId: agentId("a"), workspaceId: null } : null,
      },
      theme,
      corner: input ? "top-right" : "bottom-right",
      fontFamily: input,
      durationMs: 3000,
      maxCards: 4,
      onPress: () => {},
    });
    expect(shown).toBe(true);
    const container = body.children[0];
    const card = container.children[0];
    expect(card.style.fontFamily).toBe(expected);
  });
});

describe("showToastCard interaction", () => {
  function show(onPress = vi.fn(), maxCards = 4, dom: Parameters<typeof setupDom>[0] = { reducedMotion: true }) {
    const { body } = setupDom(dom);
    showToastCard({
      card: {
        id: "1",
        kind: "needsInput",
        badge: "Needs input",
        title: "Approve the plan",
        body: "",
        hostLabel: "",
        target: { type: "agent", hostId: hostId("h"), agentId: agentId("a"), workspaceId: null },
      },
      theme,
      corner: "top-right",
      fontFamily: "",
      durationMs: 3000,
      maxCards,
      onPress,
    });
    const container = body.children[0];
    const card = container.children[0];
    const close = card.children.find((child) => child.tag === "button")!;
    return { container, card, close, onPress };
  }

  it("opens the target and leaves when the card is clicked", () => {
    const { card, onPress } = show();
    card.fire("click");
    expect(onPress).toHaveBeenCalledOnce();
    expect(card.removed).toBe(true);
  });

  it("opens the target from Enter but not from other keys", () => {
    const { card, onPress } = show();
    card.fire("keydown", { key: "a" });
    expect(onPress).not.toHaveBeenCalled();
    card.fire("keydown", { key: "Enter" });
    expect(onPress).toHaveBeenCalledOnce();
  });

  it("opens the target from Space", () => {
    const { card, onPress } = show();
    card.fire("keydown", { key: " " });
    expect(onPress).toHaveBeenCalledOnce();
  });

  it("dismisses from the close button without opening the target", () => {
    const { card, close, onPress } = show();
    close.fire("click");
    close.fire("keydown", { key: "Enter" });
    expect(onPress).not.toHaveBeenCalled();
    expect(card.removed).toBe(true);
  });

  it("shows the full status color border and pauses the countdown while hovered", () => {
    const { card } = show();
    const countdown = card.children.at(-1)!.animations[0];
    expect(card.style.border).toBe("1px solid color-mix(in srgb, #44cc66 55%, transparent)");
    card.fire("pointerenter");
    expect(card.style.borderColor).toBe("#44cc66");
    expect(countdown.playing).toBe(false);
    card.fire("pointerleave");
    expect(card.style.borderColor).toBe("color-mix(in srgb, #44cc66 55%, transparent)");
  });

  it("runs the countdown only while Paseo is focused and the card is not hovered", () => {
    const { card } = show(vi.fn(), 4, { reducedMotion: true, focused: true });
    const countdown = card.children.at(-1)!.animations[0];
    expect(countdown.playing).toBe(true);
    card.fire("pointerenter");
    expect(countdown.playing).toBe(false);
    card.fire("pointerleave");
    expect(countdown.playing).toBe(true);
  });

  it("slides in, then fades out before it is removed", () => {
    const { card } = show(vi.fn(), 4, {});
    expect(card.animations).toHaveLength(1);
    card.fire("click");
    expect(card.removed).toBe(false);
    expect(card.style.pointerEvents).toBe("none");
    card.animations[1].onfinish?.();
    expect(card.removed).toBe(true);
  });

  it("leaves when the countdown runs out", () => {
    const { card } = show();
    card.children.at(-1)!.animations[0].onfinish?.();
    expect(card.removed).toBe(true);
  });

  it("drops the oldest card past the card limit", () => {
    const first = show(vi.fn(), 1);
    showToastCard({
      card: { id: "2", kind: "error", badge: "Error", title: "Second", body: "", hostLabel: "", target: null },
      theme,
      corner: "top-right",
      fontFamily: "",
      durationMs: 3000,
      maxCards: 1,
      onPress: () => {},
    });
    expect(first.card.removed).toBe(true);
    expect(first.container.children[0].children[0].textContent).toBe(ALERT_GLYPH.error);
  });
});
