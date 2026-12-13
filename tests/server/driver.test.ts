import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createFloatingDriver, type FloatingDriver, type HelperCard } from "../../server/floating/driver";
import { createHelperDriver, type HelperChild } from "../../server/floating/helper-driver";
import { MAC_HELPER_JS } from "../../server/floating/helper-sources.generated";
import { createMacDriver } from "../../server/floating/mac-driver";
import { createWindowsDriver } from "../../server/floating/windows-driver";
import type { HelperEvent } from "../../server/floating/protocol";
import { captureToken, daemonServerId, windowHandle } from "../ids";

const card: HelperCard = {
  key: "a", activate: windowHandle("1"), kind: "completion", glyph: "?", badge: "", title: "", body: "", hostLabel: "",
  colors: { surface: "", border: "", foreground: "", foregroundMuted: "", accent: "" },
  corner: "bottom-right", fontFamily: "", durationMs: 6000, maxCards: 4,
};

function fixture(exitOnKill = true, create: (spawn: (path: string) => HelperChild) => FloatingDriver = createWindowsDriver) {
  const children: ReturnType<typeof child>[] = [];
  function child(path: string) {
    const emitter = new EventEmitter();
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const writes: { type: string; key?: string }[] = [];
    stdin.on("data", (data: Buffer) => writes.push(JSON.parse(data.toString())));
    return Object.assign(emitter, {
      script: basename(path), source: readFileSync(path, "utf8"), path: dirname(path), stdin, stdout, stderr: new PassThrough(), writes,
      kill: vi.fn(() => { if (exitOnKill) emitter.emit("exit", 1); return true; }),
      reply: (event: HelperEvent) => stdout.write(JSON.stringify(event) + "\n"),
    });
  }
  const start = vi.fn((path: string) => {
    const next = child(path);
    children.push(next);
    return next;
  });
  return { driver: create(start), start, children };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it("does nothing on unsupported platforms", async () => {
  const driver = createFloatingDriver("linux");
  expect(driver.supported).toBe(false);
  expect(await driver.capture({ token: captureToken("token-01"), desktopDaemonId: null })).toEqual({ ok: false, reason: "helper-failed" });
  expect(await driver.show(card)).toBe(false);
  driver.dismiss(card.key);
  await driver.dispose();
});

it("picks the driver and its color format by platform", () => {
  const windows = createFloatingDriver("win32");
  const mac = createFloatingDriver("darwin");
  expect([windows.supported, mac.supported]).toEqual([true, true]);
  expect(windows.toColor("#aBc123")).toBe("#FFaBc123");
  expect(mac.toColor("#aBc123")).toBe("#aBc123");
  expect(mac.toColor("rgba(0,0,0,1)")).toBeNull();
});

it("runs the macOS helper script over the same protocol and cleans up after it", async () => {
  const own = daemonServerId("srv_this-mac");
  const { driver, children } = fixture(true, (spawn) => createMacDriver({ spawn, daemonId: async () => own }));
  const click = vi.fn();
  driver.onClick(click);
  const captured = driver.capture({ token: captureToken("token-01"), desktopDaemonId: own });
  await vi.advanceTimersByTimeAsync(0);
  const shown = driver.show({ ...card, activate: windowHandle("paseo-app") });
  const [helper] = children;
  expect(helper.script).toBe("mac-card.js");
  expect(helper.source).toBe(MAC_HELPER_JS);
  helper.reply({ type: "ready" });
  await vi.advanceTimersByTimeAsync(0);
  helper.reply({ type: "captured", token: captureToken("token-01"), hwnd: windowHandle("paseo-app") });
  helper.reply({ type: "shown", key: "a" });
  helper.reply({ type: "clicked", key: "a", activated: true });
  expect(await captured).toEqual({ ok: true, hwnd: "paseo-app" });
  expect(await shown).toBe(true);
  expect(click).toHaveBeenCalledWith("a");
  expect(helper.writes).toMatchObject([{ type: "capture" }, { type: "show", activate: "paseo-app" }]);
  const done = driver.dispose();
  helper.emit("exit", 0);
  await done;
  expect(helper.writes.at(-1)).toEqual({ type: "shutdown" });
  expect(existsSync(helper.path)).toBe(false);
});

it("claims a macOS window only for the Paseo Desktop whose own daemon runs this helper", async () => {
  const own = daemonServerId("srv_this-mac");
  const { driver, children } = fixture(true, (spawn) => createMacDriver({ spawn, daemonId: async () => own }));
  const token = captureToken("token-01");
  expect(await driver.capture({ token, desktopDaemonId: daemonServerId("srv_windows-pc") })).toEqual({ ok: false, reason: "no-window" });
  expect(await driver.capture({ token, desktopDaemonId: null })).toEqual({ ok: false, reason: "no-window" });
  expect(children).toHaveLength(0);
  const captured = driver.capture({ token, desktopDaemonId: own });
  await vi.advanceTimersByTimeAsync(0);
  const [helper] = children;
  helper.reply({ type: "ready" });
  await vi.advanceTimersByTimeAsync(0);
  helper.reply({ type: "captured", token, hwnd: windowHandle("paseo-app") });
  expect(await captured).toEqual({ ok: true, hwnd: "paseo-app" });
  helper.emit("exit", 0);
});

it("declines a macOS claim when this daemon's own id cannot be read", async () => {
  const { driver, children } = fixture(true, (spawn) => createMacDriver({ spawn, daemonId: async () => null }));
  expect(await driver.capture({ token: captureToken("token-01"), desktopDaemonId: daemonServerId("srv_any") })).toEqual({ ok: false, reason: "no-window" });
  expect(children).toHaveLength(0);
});

it("starts once and acknowledges captures, shows, and clicks", async () => {
  const { driver, start, children } = fixture();
  const click = vi.fn();
  const dismissed = vi.fn();
  driver.onClick(click);
  driver.onDismiss(dismissed);
  const captured = driver.capture({ token: captureToken("found-01"), desktopDaemonId: null });
  const missing = driver.capture({ token: captureToken("missing-01"), desktopDaemonId: null });
  const shown = driver.show(card);
  const failed = driver.show({ ...card, key: "b" });
  expect(start).toHaveBeenCalledTimes(1);
  const [helper] = children;
  expect(helper.writes).toEqual([]);
  helper.reply({ type: "ready" });
  await vi.advanceTimersByTimeAsync(0);
  helper.reply({ type: "captured", token: captureToken("found-01"), hwnd: windowHandle("23") });
  helper.reply({ type: "captured", token: captureToken("missing-01"), hwnd: null });
  helper.reply({ type: "shown", key: "a" });
  helper.reply({ type: "failed", key: "b", message: "failed" });
  helper.reply({ type: "clicked", key: "a", activated: true });
  helper.reply({ type: "dismissed", key: "a", reason: "click" });
  expect(await captured).toEqual({ ok: true, hwnd: "23" });
  expect(await missing).toEqual({ ok: false, reason: "no-window" });
  expect(await shown).toBe(true);
  expect(await failed).toBe(false);
  expect(click).toHaveBeenCalledWith("a");
  expect(dismissed).toHaveBeenCalledWith("a");
  helper.emit("exit", 0);
});

it("dismisses a show when its acknowledgement times out", async () => {
  const { driver, children } = fixture();
  const shown = driver.show(card);
  const [helper] = children;
  helper.reply({ type: "ready" });
  await vi.advanceTimersByTimeAsync(3000);
  expect(await shown).toBe(false);
  expect(helper.writes.map(({ type }) => type)).toEqual(["show", "dismiss"]);
  helper.emit("exit", 0);
});

it("cancels one queued key and leaves other queued shows alone", async () => {
  const { driver, start, children } = fixture();
  driver.dismiss("stopped");
  expect(start).not.toHaveBeenCalled();
  const cancelled = driver.show(card);
  const kept = driver.show({ ...card, key: "b" });
  driver.dismiss("a");
  const [helper] = children;
  helper.reply({ type: "ready" });
  await vi.advanceTimersByTimeAsync(0);
  expect(helper.writes.map(({ key }) => key)).toEqual(["b"]);
  helper.reply({ type: "shown", key: "b" });
  expect(await cancelled).toBe(false);
  expect(await kept).toBe(true);
  helper.emit("exit", 0);
});

it.each(["error", "exit", "timeout"])("retries after startup %s and removes the directory", async (cause) => {
  const { driver, start, children } = fixture();
  const pending = driver.capture({ token: captureToken("token-01"), desktopDaemonId: null });
  const [first] = children;
  if (cause === "error") first.emit("error", new Error("spawn"));
  if (cause === "exit") first.emit("exit", 1);
  if (cause === "timeout") await vi.advanceTimersByTimeAsync(20000);
  expect(await pending).toEqual({ ok: false, reason: "helper-failed" });
  expect(first.kill).toHaveBeenCalled();
  expect(existsSync(first.path)).toBe(false);
  const next = driver.show(card);
  expect(start).toHaveBeenCalledTimes(2);
  await driver.dispose();
  expect(await next).toBe(false);
  expect(children[1].kill).toHaveBeenCalled();
  expect(existsSync(children[1].path)).toBe(false);
  expect(await driver.show(card)).toBe(false);
  expect(start).toHaveBeenCalledTimes(2);
});

it("fails waiting calls and notifies listeners on ready exit", async () => {
  const { driver, children } = fixture();
  const exited = vi.fn();
  driver.onExit(exited);
  const pending = driver.capture({ token: captureToken("token-01"), desktopDaemonId: null });
  children[0].reply({ type: "ready" });
  await vi.advanceTimersByTimeAsync(0);
  children[0].emit("exit", 1);
  expect(await pending).toEqual({ ok: false, reason: "helper-failed" });
  expect(exited).toHaveBeenCalledOnce();
  const next = driver.show(card);
  expect(children).toHaveLength(2);
  await driver.dispose();
  expect(await next).toBe(false);
});

it("ends stdin and forces a ready child to stop even when no exit event comes", async () => {
  const { driver, children } = fixture(false);
  const pending = driver.show(card);
  const [helper] = children;
  helper.reply({ type: "ready" });
  await vi.advanceTimersByTimeAsync(0);
  const done = driver.dispose();
  expect(await pending).toBe(false);
  expect(helper.stdin.writableEnded).toBe(true);
  expect(helper.writes.at(-1)).toEqual({ type: "shutdown" });
  await vi.advanceTimersByTimeAsync(799);
  expect(helper.kill).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(301);
  expect(helper.kill).toHaveBeenCalledOnce();
  await done;
  expect(existsSync(helper.path)).toBe(false);
});

it("removes empty session directories that earlier helpers left behind", async () => {
  const root = mkdtempSync(join(tmpdir(), "ba-sweep-"));
  const stale = new Date(Date.now() - 120_000);
  const old = (name: string, file?: string) => {
    const path = join(root, name);
    mkdirSync(path);
    if (file) writeFileSync(join(path, file), "");
    utimesSync(path, stale, stale);
    return path;
  };
  const leftover = old("paseo-better-alerts-left01");
  const killed = old("paseo-better-alerts-kill01", "helper.ps1");
  const unrelated = old("other-tool-dir");
  const starting = join(root, "paseo-better-alerts-new001");
  mkdirSync(starting);
  const { driver, children } = fixture(true, (spawn) => {
    const helper = createHelperDriver((directory) => {
      const script = join(directory, "helper.ps1");
      writeFileSync(script, "");
      return spawn(script);
    }, root);
    return { ...helper, toColor: () => null, capture: ({ token }) => helper.capture(token) };
  });
  void driver.capture({ token: captureToken("token-01"), desktopDaemonId: null }).catch(() => {});
  expect([leftover, killed, unrelated, starting].map(existsSync)).toEqual([false, true, true, true]);
  expect(dirname(children[0].path)).toBe(root);
  await driver.dispose();
  rmSync(root, { recursive: true, force: true });
});
