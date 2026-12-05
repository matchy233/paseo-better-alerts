import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once, type EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { basename, dirname } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { HelperCard } from "../../server/floating/driver";
import { createWindowsDriver, spawnHelper } from "../../server/floating/windows-driver";
import { captureToken, windowHandle } from "../ids";

const colors = { surface: "#FF222222", border: "#FF333333", foreground: "#FFEEEEEE", foregroundMuted: "#FFAAAAAA", accent: "#FF44CC66" };
const card: HelperCard = {
  key: "test", activate: windowHandle("0"), kind: "completion", glyph: "✓", badge: "Completed", title: "窗口 ✓", body: "Helper smoke",
  hostLabel: "Test", colors, corner: "bottom-right", fontFamily: "", durationMs: 60000, maxCards: 4,
};

function powershell(script: string): ChildProcessWithoutNullStreams {
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  return spawn("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-STA", "-EncodedCommand", encoded], { windowsHide: true });
}

function processExists(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
    return false;
  }
}

async function waitFor(emitter: EventEmitter, event: string, timeout: number): Promise<unknown[]> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeout);
  try {
    return await once(emitter, event, { signal: abort.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function stop(child: ChildProcessWithoutNullStreams): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exit = waitFor(child, "exit", 5000);
  child.kill();
  await exit;
}

describe.runIf(process.platform === "win32" && process.env.BETTER_ALERTS_SMOKE === "1")("Windows floating helper", () => {
  const directories: string[] = [];
  const pids: number[] = [];

  function driverWithProcess(start = spawnHelper) {
    const children: ChildProcessWithoutNullStreams[] = [];
    const driver = createWindowsDriver((script) => {
      directories.push(dirname(script));
      const child = start(script);
      children.push(child);
      if (child.pid) pids.push(child.pid);
      return child;
    });
    return { driver, children };
  }

  it("captures a minimized window, shows two cards in one helper, and disposes", async () => {
    const token = randomUUID();
    const window = powershell([
      "Add-Type -AssemblyName System.Windows.Forms",
      "$form = New-Object Windows.Forms.Form",
      "$form.Text = '" + token + "'",
      "$form.WindowState = 'Minimized'",
      "$form.Add_Shown({ [Console]::WriteLine('ready') })",
      "[Windows.Forms.Application]::Run($form)",
    ].join("\n"));
    const { driver, children } = driverWithProcess();
    try {
      await waitFor(window.stdout, "data", 10000);
      const capture = await driver.capture(captureToken(token));
      expect(capture).toMatchObject({ ok: true, hwnd: expect.stringMatching(/^\d+$/) });
      if (!capture.ok) throw new Error(capture.reason);
      expect(await driver.capture(captureToken(randomUUID()))).toEqual({ ok: false, reason: "no-window" });
      expect(await driver.show({ ...card, activate: capture.hwnd })).toBe(true);
      const dismissed = new Promise<string>((resolve) => driver.onDismiss(resolve));
      driver.dismiss(card.key);
      expect(await dismissed).toBe(card.key);
      expect(await driver.show({ ...card, key: "second", fontFamily: "Segoe UI, Microsoft YaHei UI", activate: capture.hwnd })).toBe(true);
      expect(children).toHaveLength(1);
    } finally {
      await driver.dispose();
      await stop(window);
    }
  }, 35000);

  it("exits and removes its directory on EOF without driver disposal", async () => {
    const { driver, children } = driverWithProcess();
    try {
      expect(await driver.show(card)).toBe(true);
      const [child] = children;
      const exit = waitFor(child, "exit", 5000);
      child.stdin.end();
      expect(await exit).toEqual([0, null]);
      expect(existsSync(directories.at(-1)!)).toBe(false);
    } finally {
      await driver.dispose();
    }
  }, 28000);

  it("forcibly stops a helper that ignores stdin", async () => {
    const { driver, children } = driverWithProcess(() => powershell(
      "[Console]::WriteLine('{\"type\":\"ready\"}')\nStart-Sleep -Seconds 60",
    ));
    try {
      const show = driver.show(card);
      const [child] = children;
      await waitFor(child.stdout, "data", 10000);
      const start = performance.now();
      await driver.dispose();
      expect(performance.now() - start).toBeLessThan(1500);
      expect(await show).toBe(false);
      expect(processExists(child.pid!)).toBe(false);
    } finally {
      await driver.dispose();
      for (const child of children) await stop(child);
    }
  }, 13000);

  afterAll(() => {
    const patterns = directories.map((directory) => "'*" + basename(directory) + "*'").join(",");
    const script = [
      "$ProgressPreference = 'SilentlyContinue'",
      "$patterns = @(" + patterns + ")",
      "Get-CimInstance Win32_Process | Where-Object {",
      "  $item = $_",
      "  $item.ProcessId -ne $PID -and ($patterns | Where-Object { $item.CommandLine -like $_ })",
      "} | ForEach-Object { $_.ProcessId }",
    ].join("\n");
    const encoded = Buffer.from(script, "utf16le").toString("base64");
    const result = execFileSync("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
      { encoding: "utf8", windowsHide: true, timeout: 10000 }).trim();
    const running = new Set([...result.split(/\s+/).filter(Boolean).map(Number), ...pids.filter(processExists)]);
    console.log("leftover helper processes: " + running.size);
    expect(running.size).toBe(0);
    expect(directories.filter(existsSync)).toEqual([]);
  });
});
