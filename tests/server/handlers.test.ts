import { EventEmitter } from "node:events";
import { expect, it, vi } from "vitest";
import { createAlertHandlers } from "../../server/handlers";
import type { FloatingDriver, HelperCard } from "../../server/floating/driver";
import { toHexColor, toWpfColor } from "../../server/floating/protocol";
import type { ShowFloatingInput } from "../../shared/contracts";
import { agentId, captureToken, clientId, hostId, windowHandle, workspaceId } from "../ids";

const input: ShowFloatingInput = {
  clientId: clientId("first"),
  card: { id: "same", kind: "error", badge: "Error", title: "Failed", body: "", hostLabel: "", target: { type: "agent", hostId: hostId("host"), agentId: agentId("agent"), workspaceId: null } },
  theme: { surface: "#222222", border: "#333333", foreground: "#eeeeee", foregroundMuted: "#aaaaaa", accent: "#aa5555" },
  corner: "bottom-right",
  fontFamily: '"Inter", "Segoe UI", sans-serif',
  durationMs: 6000,
  maxCards: 4,
};

function fixture(supported = true, toColor = toWpfColor) {
  const events = new EventEmitter();
  const driver = {
    supported,
    toColor,
    capture: vi.fn<FloatingDriver["capture"]>().mockResolvedValue({ ok: true, hwnd: windowHandle("123") }),
    show: vi.fn<FloatingDriver["show"]>().mockResolvedValue(true),
    dismiss: vi.fn(),
    onClick: (listener: (key: string) => void) => listen("click", listener),
    onDismiss: (listener: (key: string) => void) => listen("dismiss", listener),
    onExit: (listener: () => void) => listen("exit", listener),
    dispose: async () => {},
  } satisfies FloatingDriver;
  function listen(name: string, handle: (...args: string[]) => void) {
    events.on(name, handle);
    return () => { events.off(name, handle); };
  }
  const handlers = createAlertHandlers(driver);
  const claim = (id = input.clientId) => handlers.claim({ clientId: id, token: captureToken("test-token"), desktopDaemonId: null });
  function subscribe(id = input.clientId) {
    const controller = new AbortController();
    const push = vi.fn().mockResolvedValue(undefined);
    handlers.subscribe({ clientId: id }, { push, signal: controller.signal });
    return { controller, push };
  }
  return { driver, events, handlers, claim, subscribe };
}

it("hands the helper colors in the format its driver asks for", async () => {
  const { driver, handlers, claim, subscribe } = fixture(true, toHexColor);
  subscribe();
  await claim();
  expect(await handlers.show(input)).toEqual({ ok: true });
  expect(driver.show.mock.calls[0][0].colors).toEqual(input.theme);
});

it("returns the appropriate reason when a card cannot be shown", async () => {
  const unsupported = fixture(false);
  expect(await unsupported.claim()).toEqual({ ok: false, reason: "unsupported-platform" });
  expect(await unsupported.handlers.show(input)).toEqual({ ok: false, reason: "unsupported-platform" });
  const { driver, handlers, claim, subscribe } = fixture();
  expect(await handlers.show(input)).toEqual({ ok: false, reason: "no-click-stream" });
  subscribe();
  expect(await handlers.show(input)).toEqual({ ok: false, reason: "no-window" });
  driver.capture.mockResolvedValueOnce({ ok: false, reason: "helper-failed" });
  expect(await claim()).toEqual({ ok: false, reason: "helper-failed" });
  expect(await claim()).toEqual({ ok: true });
  expect(await handlers.show({ ...input, theme: { ...input.theme, accent: "red" } })).toEqual({ ok: false, reason: "invalid-theme" });
  driver.show.mockResolvedValueOnce(false);
  expect(await handlers.show(input)).toEqual({ ok: false, reason: "helper-failed" });
});

it("shows with the claimed handle and isolates routes for clients sharing a card id", async () => {
  const { driver, events, handlers, claim, subscribe } = fixture();
  const first = subscribe();
  const second = subscribe(clientId("second"));
  await claim();
  driver.capture.mockResolvedValueOnce({ ok: true, hwnd: windowHandle("789") });
  await claim(clientId("second"));
  driver.show.mockImplementationOnce(async (card) => {
    events.emit("click", card.key);
    return true;
  });
  expect(await handlers.show(input)).toEqual({ ok: true });
  expect(await handlers.show({ ...input, clientId: clientId("second"), fontFamily: '"Foo\'s Font", "Noto Sans, CJK", Segoe UI' })).toEqual({ ok: true });
  const [a, b] = driver.show.mock.calls.map(([card]) => card);
  expect(a).toMatchObject({ kind: "error", glyph: "!", activate: "123", colors: { surface: "#FF222222" }, fontFamily: "Inter, Segoe UI" });
  expect(b.activate).toBe("789");
  expect(b.fontFamily).toBe("Foo's Font, Segoe UI");
  expect(a.key).not.toBe(b.key);
  events.emit("click", b.key);
  const click = { cardId: input.card.id, target: input.card.target };
  expect(first.push.mock.calls).toEqual([[click]]);
  expect(second.push.mock.calls).toEqual([[click]]);
});

it("drops routes on failed show, dismissal, and helper exit without dropping the handle", async () => {
  const { driver, events, handlers, claim, subscribe } = fixture();
  const sub = subscribe();
  await claim();
  driver.show.mockResolvedValueOnce(false);
  await handlers.show(input);
  const key = (index: number) => driver.show.mock.calls[index][0].key;
  events.emit("click", key(0));
  await handlers.show(input);
  events.emit("dismiss", key(1));
  events.emit("click", key(1));
  await handlers.show(input);
  events.emit("exit");
  events.emit("click", key(2));
  expect(sub.push).not.toHaveBeenCalled();
  expect(await handlers.show(input)).toEqual({ ok: true });
  expect(driver.show.mock.calls[3][0].activate).toBe("123");
});

it("dismisses outstanding routes on abort, including a still-pending show", async () => {
  const { driver, events, handlers, claim, subscribe } = fixture();
  const sub = subscribe();
  await claim();
  await handlers.show(input);
  let resolve!: (result: boolean) => void;
  driver.show.mockImplementationOnce((_card: HelperCard) => new Promise((done) => { resolve = done; }));
  const pending = handlers.show(input);
  sub.controller.abort();
  const keys = driver.show.mock.calls.map(([card]) => card.key);
  expect(driver.dismiss.mock.calls).toEqual(keys.map((key) => [key]));
  for (const key of keys) events.emit("click", key);
  resolve(true);
  expect(await pending).toEqual({ ok: false, reason: "helper-failed" });
  expect(sub.push).not.toHaveBeenCalled();
  expect(await handlers.show(input)).toEqual({ ok: false, reason: "no-click-stream" });
});

it("returns a workspace target in the click event", async () => {
  const { events, handlers, claim, subscribe, driver } = fixture();
  const stream = subscribe();
  await claim();
  const target = { type: "workspace" as const, hostId: hostId("host"), workspaceId: workspaceId("work") };
  driver.show.mockImplementationOnce(async (card) => {
    events.emit("click", card.key);
    return true;
  });
  await handlers.show({ ...input, card: { ...input.card, target } });
  expect(stream.push.mock.calls).toEqual([[{ cardId: input.card.id, target }]]);
});
