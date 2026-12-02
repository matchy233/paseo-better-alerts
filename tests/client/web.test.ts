import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const platform = vi.hoisted(() => ({ OS: "web" }));
vi.mock("react-native", () => ({ Platform: platform }));

import { clearToastCards, hostFontFamily, showToastCard } from "../../client/web";
import type { FloatingTheme } from "../../shared/alerts";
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
  remove(): void;
  animate(): { onfinish: null; play(): void; pause(): void; cancel(): void };
  addEventListener(): void;
  removeEventListener(): void;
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
    remove() {},
    animate: () => ({ onfinish: null, play() {}, pause() {}, cancel() {} }),
    addEventListener() {},
    removeEventListener() {},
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
    hasFocus: () => false,
    createElement: makeElement,
    querySelector: (selector: string) => {
      if (mounted && (selector.includes("#root") || selector.includes("#overlay-root"))) return mounted;
      return null;
    },
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
  vi.stubGlobal("window", {
    matchMedia: () => ({ matches: false }),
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
