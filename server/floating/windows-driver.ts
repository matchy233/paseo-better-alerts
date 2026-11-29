import { spawnProcess } from "@getpaseo/plugin/server";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CaptureResult, FloatingDriver } from "./driver";
import { HELPER_PS1, OVERLAY_CORE_CSHARP } from "./overlay-core";
import { OVERLAY_VIEW_CSHARP } from "./overlay-view";
import { createLineDecoder, encodeCommand, type HelperCommand, type HelperEvent } from "./protocol";

interface HelperChild extends Pick<ChildProcessWithoutNullStreams, "kill" | "stdin" | "stdout" | "stderr"> {
  on(event: "exit" | "error", listener: () => void): unknown;
}
type Pending<T> = ReturnType<typeof pending<T>>;
const HELPER_FAILED: CaptureResult = { ok: false, reason: "helper-failed" };

function pending<T>() {
  let resolve!: (value: T) => void;
  let timer: NodeJS.Timeout | undefined;
  const promise = new Promise<T>((done) => { resolve = done; });
  return {
    promise,
    settle(value: T) {
      clearTimeout(timer);
      resolve(value);
    },
    after(ms: number, run: () => void) {
      timer = setTimeout(run, ms);
    },
  };
}

function listen<T extends unknown[]>(listeners: Set<(...args: T) => void>, listener: (...args: T) => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function removeDirectory(directory: string): void {
  try { rmSync(directory, { recursive: true, force: true }); } catch {}
}

export function spawnHelper(script: string): ChildProcessWithoutNullStreams {
  return spawnProcess("powershell.exe", [
    "-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-STA", "-File", script,
  ], { stdio: "pipe", cwd: tmpdir(), windowsHide: true });
}

interface Session {
  child: HelperChild;
  directory: string;
  ready: Pending<boolean>;
  exited: Promise<boolean>;
  starting: boolean;
  captures: Map<string, Pending<CaptureResult>>;
  shows: Map<string, Pending<boolean>>;
  written: Set<string>;
}

function send(session: Session, command: HelperCommand): void {
  session.child.stdin.write(encodeCommand(command));
}

function exitedWithin(session: Session, ms: number): Promise<boolean> {
  const result = pending<boolean>();
  result.after(ms, () => result.settle(false));
  void session.exited.then(result.settle);
  return result.promise;
}

export function createWindowsDriver(spawn: (script: string) => HelperChild = spawnHelper): FloatingDriver {
  const clicks = new Set<(key: string) => void>();
  const dismissals = new Set<(key: string) => void>();
  const exits = new Set<() => void>();
  let active: Session | undefined;
  let disposed: Promise<void> | undefined;

  function detach(session: Session): void {
    active = undefined;
    session.ready.settle(false);
    for (const capture of session.captures.values()) capture.settle(HELPER_FAILED);
    for (const show of session.shows.values()) show.settle(false);
    session.captures.clear();
    session.shows.clear();
    session.written.clear();
  }

  function lost(session: Session, kill: boolean): void {
    if (session !== active) return;
    detach(session);
    if (kill || session.starting) session.child.kill();
    removeDirectory(session.directory);
    if (!session.starting) for (const listener of exits) listener();
  }

  function settleShow(session: Session, key: string, shown: boolean): void {
    session.shows.get(key)?.settle(shown);
    session.shows.delete(key);
  }

  function receive(session: Session, event: HelperEvent): void {
    if (session !== active) return;
    switch (event.type) {
      case "ready":
        session.starting = false;
        session.ready.settle(true);
        break;
      case "captured":
        session.captures.get(event.token)?.settle(event.hwnd
          ? { ok: true, hwnd: event.hwnd }
          : { ok: false, reason: "no-window" });
        session.captures.delete(event.token);
        break;
      case "shown":
        settleShow(session, event.key, true);
        break;
      case "failed":
        session.written.delete(event.key);
        settleShow(session, event.key, false);
        break;
      case "clicked":
        for (const listener of clicks) listener(event.key);
        break;
      case "dismissed":
        session.written.delete(event.key);
        settleShow(session, event.key, false);
        for (const listener of dismissals) listener(event.key);
        break;
    }
  }

  function start(): Session | undefined {
    if (disposed || active) return active;
    let directory: string | undefined;
    try {
      directory = mkdtempSync(join(tmpdir(), "paseo-better-alerts-"));
      const script = join(directory, "helper.ps1");
      writeFileSync(join(directory, "core.cs"), OVERLAY_CORE_CSHARP);
      writeFileSync(join(directory, "view.cs"), OVERLAY_VIEW_CSHARP);
      writeFileSync(script, HELPER_PS1);
      const child = spawn(script);
      const exit = pending<boolean>();
      const session: Session = {
        child, directory, ready: pending(), exited: exit.promise, starting: true,
        captures: new Map(), shows: new Map(), written: new Set(),
      };
      active = session;
      session.ready.after(20000, () => lost(session, true));
      child.stdout.on("data", createLineDecoder((event) => receive(session, event)));
      child.stderr.resume();
      child.stdin.on("error", () => lost(session, true));
      child.on("error", () => lost(session, true));
      child.on("exit", () => {
        exit.settle(true);
        lost(session, false);
      });
      return session;
    } catch {
      if (directory) removeDirectory(directory);
      return undefined;
    }
  }

  function dismiss(key: string): void {
    const session = active;
    if (!session) return;
    settleShow(session, key, false);
    if (session.written.delete(key)) send(session, { type: "dismiss", key });
  }

  async function stop(session: Session): Promise<void> {
    if (session.starting) {
      session.child.kill();
    } else {
      session.child.stdin.end(encodeCommand({ type: "shutdown" }));
      if (!(await exitedWithin(session, 800))) {
        session.child.kill();
        await exitedWithin(session, 300);
      }
    }
    removeDirectory(session.directory);
  }

  return {
    supported: true,
    async capture(token) {
      const session = start();
      if (!session || !(await session.ready.promise) || active !== session) return HELPER_FAILED;
      const existing = session.captures.get(token);
      if (existing) return existing.promise;
      const result = pending<CaptureResult>();
      session.captures.set(token, result);
      result.after(2500, () => {
        session.captures.delete(token);
        result.settle(HELPER_FAILED);
      });
      send(session, { type: "capture", token });
      return result.promise;
    },
    async show(card) {
      const session = start();
      if (!session) return false;
      const { key } = card;
      const result = pending<boolean>();
      session.shows.set(key, result);
      if (await session.ready.promise && session.shows.get(key) === result) {
        session.written.add(key);
        result.after(3000, () => dismiss(key));
        send(session, { type: "show", ...card });
      }
      return result.promise;
    },
    dismiss,
    onClick: (listener) => listen(clicks, listener),
    onDismiss: (listener) => listen(dismissals, listener),
    onExit: (listener) => listen(exits, listener),
    dispose() {
      if (disposed) return disposed;
      const session = active;
      if (session) detach(session);
      disposed = session ? stop(session) : Promise.resolve();
      return disposed;
    },
  };
}
