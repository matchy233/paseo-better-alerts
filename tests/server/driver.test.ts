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

function fixture(create: (spawn: (path: string) => HelperChild) => FloatingDriver = createWindowsDriver) {
  const children: ReturnType<typeof child>[] = [];
  function child(path: string) {
    const emitter = new EventEmitter();
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const writes: { type: string; key?: string }[] = [];
    stdin.on("data", (data: Buffer) => writes.push(JSON.parse(data.toString())));
    return Object.assign(emitter, {
      script: basename(path), source: readFileSync(path, "utf8"), path: dirname(path), stdin, stdout, stderr: new PassThrough(), writes,
      kill: vi.fn(() => { emitter.emit("exit", 1); return true; }),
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

it("picks platform drivers and declines unsupported platforms", async () => {
  expect(createFloatingDriver("win32").toColor("#aBc123")).toBe("#FFaBc123");
  expect(createFloatingDriver("darwin").toColor("#aBc123")).toBe("#aBc123");
  const linux = createFloatingDriver("linux");
  expect(linux.supported).toBe(false);
  expect(await linux.capture({ token: captureToken("token-01"), desktopDaemonId: null })).toEqual({ ok: false, reason: "helper-failed" });
});

it("claims a macOS window only when desktopDaemonId matches the local daemon, then runs helper protocol and cleans up", async () => {
  const own = daemonServerId("srv_this-mac");
  const token = captureToken("token-01");
  const { driver, children } = fixture((spawn) => createMacDriver({ spawn, daemonId: async () => own }));
  const click = vi.fn();
  driver.onClick(click);

  expect(await driver.capture({ token, desktopDaemonId: daemonServerId("srv_windows-pc") })).toEqual({ ok: false, reason: "no-window" });
  expect(await driver.capture({ token, desktopDaemonId: null })).toEqual({ ok: false, reason: "no-window" });
  expect(children).toHaveLength(0);

  const captured = driver.capture({ token, desktopDaemonId: own });
  await vi.advanceTimersByTimeAsync(0);
  const shown = driver.show({ ...card, activate: windowHandle("paseo-app") });
  const [helper] = children;
  expect(helper.script).toBe("mac-card.js");
  expect(helper.source).toBe(MAC_HELPER_JS);
  helper.reply({ type: "ready" });
  await vi.advanceTimersByTimeAsync(0);
  helper.reply({ type: "captured", token, hwnd: windowHandle("paseo-app") });
  helper.reply({ type: "shown", key: "a" });
  helper.reply({ type: "clicked", key: "a", activated: true });
  expect(await captured).toEqual({ ok: true, hwnd: "paseo-app" });
  expect(await shown).toBe(true);
  expect(click).toHaveBeenCalledWith("a");

  const done = driver.dispose();
  helper.emit("exit", 0);
  await done;
  expect(existsSync(helper.path)).toBe(false);
});

it("runs Windows helper capture, show, click, and retries after helper exit", async () => {
  const { driver, start, children } = fixture();
  const click = vi.fn();
  const exited = vi.fn();
  driver.onClick(click);
  driver.onExit(exited);

  const captured = driver.capture({ token: captureToken("found-01"), desktopDaemonId: null });
  const shown = driver.show(card);
  const [first] = children;
  first.reply({ type: "ready" });
  await vi.advanceTimersByTimeAsync(0);
  first.reply({ type: "captured", token: captureToken("found-01"), hwnd: windowHandle("23") });
  first.reply({ type: "shown", key: "a" });
  first.reply({ type: "clicked", key: "a", activated: true });
  expect(await captured).toEqual({ ok: true, hwnd: "23" });
  expect(await shown).toBe(true);
  expect(click).toHaveBeenCalledWith("a");

  first.emit("exit", 1);
  expect(exited).toHaveBeenCalledOnce();
  const next = driver.show(card);
  expect(start).toHaveBeenCalledTimes(2);
  await driver.dispose();
  expect(await next).toBe(false);
});

it("sweeps stale empty session directories left behind by earlier helpers", async () => {
  const root = mkdtempSync(join(tmpdir(), "ba-sweep-"));
  const stale = new Date(Date.now() - 120_000);
  const leftover = join(root, "paseo-better-alerts-left01");
  const unrelated = join(root, "other-tool-dir");
  mkdirSync(leftover);
  mkdirSync(unrelated);
  utimesSync(leftover, stale, stale);
  utimesSync(unrelated, stale, stale);

  const { driver } = fixture((spawn) => {
    const helper = createHelperDriver((directory) => {
      const script = join(directory, "helper.ps1");
      writeFileSync(script, "");
      return spawn(script);
    }, root);
    return { ...helper, toColor: () => null, capture: ({ token }) => helper.capture(token) };
  });
  void driver.capture({ token: captureToken("token-01"), desktopDaemonId: null }).catch(() => {});
  expect(existsSync(leftover)).toBe(false);
  expect(existsSync(unrelated)).toBe(true);
  await driver.dispose();
  rmSync(root, { recursive: true, force: true });
});
