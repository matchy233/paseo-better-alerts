import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import * as NodePath from "node:path";
import { expect, test } from "@playwright/test";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { BETTER_ALERTS_PLUGIN_ID, startIsolatedDaemon, type IsolatedDaemon } from "./support/daemon";

const STAND_IN_SCRIPT = NodePath.resolve(process.cwd(), "e2e", "support", "stand-in.ps1");

function listHelperPids(): number[] {
  const script = [
    "$ProgressPreference = 'SilentlyContinue'",
    "Get-CimInstance Win32_Process -Filter \"Name = 'powershell.exe'\" | Where-Object {",
    "  $_.ProcessId -ne $PID -and $_.CommandLine -like '*paseo-better-alerts-*'",
    "} | ForEach-Object { $_.ProcessId }",
  ].join("\n");
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  const output = execFileSync(
    "powershell.exe",
    ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
    { encoding: "utf8", windowsHide: true, timeout: 15_000 },
  ).trim();
  return output.split(/\s+/).filter(Boolean).map(Number);
}

function killTree(child: ChildProcess | undefined): void {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
  try {
    execFileSync("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], {
      windowsHide: true,
      stdio: "ignore",
    });
  } catch {
    // Already exited.
  }
}

function hasBooleanFlag(value: unknown, key: string): boolean {
  if (typeof value !== "object" || value === null) return false;
  return Reflect.get(value, "ok") === true || Reflect.get(value, key) === true;
}

test.describe("Windows floating helper daemon lifecycle", () => {
  test.skip(process.platform !== "win32", "Floating helper is Windows-only");

  let daemon: IsolatedDaemon;

  test.beforeAll(async () => {
    test.setTimeout(120_000);
    daemon = await startIsolatedDaemon();
  });

  test.afterAll(async () => {
    if (daemon) await daemon.stop();
  });

  test("claims a window, shows a floating card, and cleans up helper on plugin reload and remove", async () => {
    const preexistingHelpers = new Set(listHelperPids());
    const ourHelpers = () => listHelperPids().filter((pid) => !preexistingHelpers.has(pid));

    const token = randomUUID();
    const standIn = spawn(
      "powershell.exe",
      ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-STA", "-File", STAND_IN_SCRIPT, token],
      { windowsHide: true },
    );

    try {
      if (!standIn.stdout) throw new Error("Stand-in process has no stdout");
      await once(standIn.stdout, "data", { signal: AbortSignal.timeout(15_000) });

      for (const operation of ["reload", "remove"] as const) {
        const clientId = randomUUID();
        const client = new DaemonClient({
          url: `ws://${daemon.host}/ws`,
          clientId,
          clientType: "cli",
        });

        try {
          await client.connect();
          const subscription = client.observePluginRpc(BETTER_ALERTS_PLUGIN_ID, "alerts.floating-clicks", {
            clientId,
          });
          subscription.subscribe({ snapshot() {}, update() {}, error() {} });
          await subscription.ready;

          const claim = await client.invokePluginRpc(BETTER_ALERTS_PLUGIN_ID, "alerts.claim-window", {
            clientId,
            token,
            desktopDaemonId: null,
          });
          const show = await client.invokePluginRpc(BETTER_ALERTS_PLUGIN_ID, "alerts.show-floating", {
            clientId,
            card: {
              id: `sample-${operation}`,
              kind: "completion",
              badge: "Completed",
              title: "E2E",
              body: `${operation} lifecycle check`,
              hostLabel: "Stand-in",
              target: null,
            },
            theme: {
              surface: "#222222",
              border: "#333333",
              foreground: "#eeeeee",
              foregroundMuted: "#aaaaaa",
              accent: "#44cc66",
            },
            corner: "bottom-right",
            durationMs: 60_000,
            maxCards: 4,
          });

          expect(hasBooleanFlag(claim, "claimed")).toBe(true);
          expect(hasBooleanFlag(show, "shown")).toBe(true);

          const spawnedPids = ourHelpers();
          expect(spawnedPids).toHaveLength(1);

          await daemon.runCliChecked(["plugin", operation, BETTER_ALERTS_PLUGIN_ID, "--json"], `plugin ${operation}`);

          await expect
            .poll(() => spawnedPids.every((pid) => !ourHelpers().includes(pid)), { timeout: 10_000 })
            .toBe(true);

          if (operation === "reload") {
            const ls = await daemon.runCliChecked(["plugin", "ls", BETTER_ALERTS_PLUGIN_ID, "--json"], "plugin ls");
            expect(ls.stdout).toMatch(/running/);
          }
        } finally {
          await client.close();
        }
      }

      expect(ourHelpers()).toEqual([]);
    } finally {
      killTree(standIn);
    }
  });
});
