import { mkdtempSync, readdirSync, rmdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import type { CaptureToken, WindowHandle } from "../../shared/ids";
import type { CaptureResult, FloatingDriver } from "./driver";
import { createLineDecoder, encodeCommand, type HelperCard, type HelperCommand, type HelperEvent } from "./protocol";

export interface HelperChild extends Pick<ChildProcessWithoutNullStreams, "kill" | "stdin" | "stdout" | "stderr"> {
  on(event: "exit" | "error", listener: () => void): unknown;
}
export type HelperLaunch = (directory: string) => HelperChild;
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

const SESSION_PREFIX = "paseo-better-alerts-";
const LEFTOVER_AGE_MS = 60_000;

/** A helper deletes its files on exit but on Windows sometimes fails to delete the directory itself. Only an empty
 * directory is removed, because one that still has files may belong to a helper another daemon is running. */
function removeLeftoverSessions(root: string): void {
  try {
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || !entry.name.startsWith(SESSION_PREFIX)) continue;
      const path = join(root, entry.name);
      try {
        if (Date.now() - statSync(path).mtimeMs > LEFTOVER_AGE_MS) rmdirSync(path);
      } catch {}
    }
  } catch {}
}

interface Session {
  child: HelperChild;
  directory: string;
  ready: Pending<boolean>;
  exited: Promise<boolean>;
  starting: boolean;
  captures: Map<CaptureToken, Pending<CaptureResult>>;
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

class HelperSessions {
  readonly clicks = new Set<(key: string) => void>();
  readonly dismissals = new Set<(key: string) => void>();
  readonly exits = new Set<() => void>();
  private active: Session | undefined;
  private disposed: Promise<void> | undefined;
  private swept = false;

  constructor(private readonly launch: HelperLaunch, private readonly root: string) {}

  private detach(session: Session): void {
    this.active = undefined;
    session.ready.settle(false);
    for (const capture of session.captures.values()) capture.settle(HELPER_FAILED);
    for (const show of session.shows.values()) show.settle(false);
    session.captures.clear();
    session.shows.clear();
    session.written.clear();
  }

  private lost(session: Session, kill: boolean): void {
    if (session !== this.active) return;
    this.detach(session);
    if (kill || session.starting) session.child.kill();
    removeDirectory(session.directory);
    if (!session.starting) for (const listener of this.exits) listener();
  }

  private settleShow(session: Session, key: string, shown: boolean): void {
    session.shows.get(key)?.settle(shown);
    session.shows.delete(key);
  }

  private settleCapture(session: Session, token: CaptureToken, hwnd: WindowHandle | null): void {
    session.captures.get(token)?.settle(hwnd ? { ok: true, hwnd } : { ok: false, reason: "no-window" });
    session.captures.delete(token);
  }

  private receive(session: Session, event: HelperEvent): void {
    if (session !== this.active) return;
    switch (event.type) {
      case "ready":
        session.starting = false;
        session.ready.settle(true);
        break;
      case "captured":
        this.settleCapture(session, event.token, event.hwnd);
        break;
      case "shown":
        this.settleShow(session, event.key, true);
        break;
      case "failed":
        session.written.delete(event.key);
        this.settleShow(session, event.key, false);
        break;
      case "clicked":
        this.clicks.forEach((listener) => listener(event.key));
        break;
      case "dismissed":
        session.written.delete(event.key);
        this.settleShow(session, event.key, false);
        this.dismissals.forEach((listener) => listener(event.key));
        break;
      default: {
        const exhaustive: never = event;
        void exhaustive;
        break;
      }
    }
  }

  private start(): Session | undefined {
    if (this.disposed || this.active) return this.active;
    if (!this.swept) {
      this.swept = true;
      removeLeftoverSessions(this.root);
    }
    let directory: string | undefined;
    try {
      directory = mkdtempSync(join(this.root, SESSION_PREFIX));
      const child = this.launch(directory);
      const exit = pending<boolean>();
      const session: Session = {
        child, directory, ready: pending(), exited: exit.promise, starting: true,
        captures: new Map(), shows: new Map(), written: new Set(),
      };
      this.active = session;
      session.ready.after(20000, () => this.lost(session, true));
      child.stdout.on("data", createLineDecoder((event) => this.receive(session, event)));
      child.stderr.resume();
      child.stdin.on("error", () => this.lost(session, true));
      child.on("error", () => this.lost(session, true));
      child.on("exit", () => {
        exit.settle(true);
        this.lost(session, false);
      });
      return session;
    } catch {
      if (directory) removeDirectory(directory);
      return undefined;
    }
  }

  dismiss(key: string): void {
    const session = this.active;
    if (!session) return;
    this.settleShow(session, key, false);
    if (session.written.delete(key)) send(session, { type: "dismiss", key });
  }

  private async stop(session: Session): Promise<void> {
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

  async capture(token: CaptureToken): Promise<CaptureResult> {
    const session = this.start();
    if (!session || !(await session.ready.promise) || this.active !== session) return HELPER_FAILED;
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
  }

  async show(card: HelperCard): Promise<boolean> {
    const session = this.start();
    if (!session) return false;
    const { key } = card;
    const result = pending<boolean>();
    session.shows.set(key, result);
    if (await session.ready.promise && session.shows.get(key) === result) {
      session.written.add(key);
      result.after(3000, () => this.dismiss(key));
      send(session, { type: "show", ...card });
    }
    return result.promise;
  }

  dispose(): Promise<void> {
    if (this.disposed) return this.disposed;
    const session = this.active;
    if (session) this.detach(session);
    this.disposed = session ? this.stop(session) : Promise.resolve();
    return this.disposed;
  }
}

export type HelperDriver = Omit<FloatingDriver, "toColor" | "capture"> & {
  capture(token: CaptureToken): Promise<CaptureResult>;
};

export function createHelperDriver(launch: HelperLaunch, root = tmpdir()): HelperDriver {
  const driver = new HelperSessions(launch, root);
  return {
    supported: true,
    capture: driver.capture.bind(driver),
    show: driver.show.bind(driver),
    dismiss: driver.dismiss.bind(driver),
    onClick: (listener) => listen(driver.clicks, listener),
    onDismiss: (listener) => listen(driver.dismissals, listener),
    onExit: (listener) => listen(driver.exits, listener),
    dispose: driver.dispose.bind(driver),
  };
}
