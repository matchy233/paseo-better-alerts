// Real Paseo Desktop (Electron) e2e for the floating card path:
// app in background -> stub agent error -> WPF floating card on the desktop -> click -> app in front at the target.
// Windows only. Needs Paseo Desktop installed (no external LLM provider required). Moves the real mouse and clicks
// once (~1 s), so the screen must be unlocked. Never touches the user's running Paseo, its home, or port 6767.
// Fully isolated: a second Paseo.exe with its own userData (own single-instance lock), its own PASEO_HOME and
// a free port.
// Usage (from any dir): npm run e2e:desktop
import { execFile, execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, realpath, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "@playwright/test";

const require = createRequire(import.meta.url);
const cliBin = join(dirname(require.resolve("@getpaseo/cli/package.json")), "bin", "paseo");
const checkout = await realpath(process.argv[2] ?? fileURLToPath(new URL("../..", import.meta.url)));
const stubPluginDir = join(checkout, "e2e", "support", "stub-provider");
const PLUGIN = "paseo-better-alerts";
const PASEO_EXE = process.env.PASEO_EXE ?? join(process.env.LOCALAPPDATA, "Programs/Paseo/Paseo.exe");
const scratch = process.env.E2E_SCRATCH ?? join(tmpdir(), "better-alerts-e2e");
const runId = randomUUID().slice(0, 8);
const evidence = join(scratch, "desktop-evidence-" + new Date().toISOString().replace(/[:.]/g, "-"));
const home = join(scratch, "dhome-" + runId);
const userData = join(scratch, "duserdata-" + runId);
await mkdir(evidence, { recursive: true });

const results = [];
const record = (name, ok, detail = "") => { results.push({ name, ok, detail }); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`); };

async function freePort() {
  const s = createServer().listen(0, "127.0.0.1");
  await once(s, "listening");
  const { port } = s.address();
  await new Promise((d) => s.close(d));
  return port === 6767 || port === 6768 ? freePort() : port;
}
function ps(script, timeout = 20000) {
  const encoded = Buffer.from("$ProgressPreference='SilentlyContinue'\n" + script, "utf16le").toString("base64");
  return execFileSync("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded], { encoding: "utf8", windowsHide: true, timeout }).trim();
}
const WIN32 = `Add-Type @"
using System; using System.Runtime.InteropServices; using System.Text; using System.Collections.Generic;
public static class W {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint f);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint f);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint x, uint y, uint d, UIntPtr e);
  public struct POINT { public int X, Y; }
  public static string Click(long hwnd, int x, int y) {
    POINT at; at.X = x; at.Y = y; POINT old; GetCursorPos(out old);
    IntPtr hit = GetAncestor(WindowFromPoint(at), 2);
    if (hit.ToInt64() != hwnd) { var cls = new StringBuilder(256); GetClassName(hit, cls, 256); RECT hr; GetWindowRect(hit, out hr); uint hp; GetWindowThreadProcessId(hit, out hp);
      return "refused: point is over " + cls + " pid " + hp + " [" + hr.L + "," + hr.T + "," + hr.R + "," + hr.B + "]"; }
    SetCursorPos(x, y); System.Threading.Thread.Sleep(150);
    mouse_event(2, 0, 0, 0, UIntPtr.Zero); System.Threading.Thread.Sleep(60); mouse_event(4, 0, 0, 0, UIntPtr.Zero);
    System.Threading.Thread.Sleep(100); SetCursorPos(old.X, old.Y);
    return "clicked";
  }
  public struct RECT { public int L, T, R, B; }
  public static List<string> Windows(uint want) {
    var o = new List<string>();
    EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p);
      if (p == want && IsWindowVisible(h)) { RECT r; GetWindowRect(h, out r); var sb = new StringBuilder(256); GetWindowText(h, sb, 256);
        o.Add(h.ToInt64() + "|" + r.L + "|" + r.T + "|" + r.R + "|" + r.B + "|" + sb); }
      return true; }, IntPtr.Zero);
    return o;
  }
}
"@`;
const windowsOf = (pid) => ps(`${WIN32}\n[W]::Windows(${pid}) | ForEach-Object { $_ }`).split(/\r?\n/).filter(Boolean)
  .map((line) => { const [h, l, t, r, b, ...title] = line.split("|"); return { hwnd: h, rect: [+l, +t, +r, +b], title: title.join("|") }; });
const foregroundPid = () => Number(ps(`${WIN32}\n$p=[uint32]0; [void][W]::GetWindowThreadProcessId([W]::GetForegroundWindow(), [ref]$p); $p`));
const helperPids = () => ps(`Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" | Where-Object { $_.CommandLine -like '*paseo-better-alerts-*' } | ForEach-Object { $_.ProcessId }`)
  .split(/\s+/).filter(Boolean).map(Number);
const screenshot = (file) => ps(`Add-Type -AssemblyName System.Windows.Forms,System.Drawing
$b=[System.Windows.Forms.SystemInformation]::VirtualScreen; $bmp=New-Object System.Drawing.Bitmap $b.Width,$b.Height
$g=[System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($b.Left,$b.Top,0,0,$bmp.Size);$bmp.Save('${file.replace(/'/g, "''")}'); $g.Dispose(); $bmp.Dispose()`);

const before = new Set(helperPids());
let app;
let browser;
const port = await freePort();
const cdpPort = await freePort();
const host = "127.0.0.1:" + port;
const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^PASEO_/i.test(k) && !/^ELECTRON_/i.test(k)));
// The desktop strips PASEO_LISTEN/PASEO_RELAY_* before launching its daemon; listen comes from config.json.
const env = { ...clean, PASEO_HOME: home, PASEO_ELECTRON_USER_DATA_DIR: userData };
const cli = (args, timeout = 60000) => new Promise((done) => execFile(process.execPath, [cliBin, "--host", host, ...args],
  { env: { ...clean, PASEO_HOME: home }, timeout, windowsHide: true }, (e, stdout, stderr) => done({ code: e?.code ?? 0, stdout, stderr })));

async function cdpEval(expression) {
  const list = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
  const target = list.find((t) => t.type === "page" && !t.url.startsWith("devtools:"));
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((done, fail) => { ws.onopen = done; ws.onerror = fail; });
  const reply = new Promise((done) => { ws.onmessage = (m) => { const msg = JSON.parse(m.data); if (msg.id === 1) done(msg); }; });
  ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression, returnByValue: true } }));
  const msg = await reply;
  ws.close();
  return msg.result?.result?.value;
}

try {
  await mkdir(home, { recursive: true });
  await mkdir(userData, { recursive: true });
  await writeFile(join(home, "config.json"), JSON.stringify({ version: 1, pluginsEnabled: true, daemon: { listen: host, relay: { enabled: false } } }));
  await writeFile(join(userData, "desktop-settings.json"), JSON.stringify({
    releaseChannel: "stable", updates: { mode: "off" }, notifications: { playSound: false },
    daemon: { manageBuiltInDaemon: true, keepRunningAfterQuit: false },
  }));
  app = spawn(PASEO_EXE, ["--remote-debugging-port=" + cdpPort], { env, stdio: "ignore" });
  console.log(`Isolated Paseo Desktop pid ${app.pid}, daemon ${host}, CDP ${cdpPort}`);

  let up = false;
  for (let i = 0; i < 120 && !up; i++) { await delay(1000); up = (await cli(["status"], 5000)).code === 0; }
  record("isolated desktop starts its own daemon on the scratch home", up);
  if (!up) throw new Error("daemon not up");

  const addStub = await cli(["plugin", "add", stubPluginDir, "--json"], 120000);
  const lsStub = await cli(["plugin", "ls", "e2e-stub-provider", "--json"]);
  record("stub provider plugin installs and reaches running", addStub.code === 0 && /running/.test(lsStub.stdout), addStub.stderr);

  const add = await cli(["plugin", "add", checkout, "--json"], 120000);
  const ls = await cli(["plugin", "ls", PLUGIN, "--json"]);
  record("plugin installs by path and reaches running", add.code === 0 && /running/.test(ls.stdout), add.stderr);

  browser = await chromium.connectOverCDP("http://127.0.0.1:" + cdpPort);
  let page;
  for (let i = 0; i < 60 && !page; i++) {
    page = browser.contexts().flatMap((c) => c.pages()).find((p) => !p.url().startsWith("devtools:") && !p.url().startsWith("about:"));
    if (!page) await delay(500);
  }
  if (!page) throw new Error("no renderer page");
  // Paseo's own OS notification for the agent error pops in the same corner and covers the card until it times out.
  await page.evaluate(() => {
    const key = "@paseo:app-settings";
    const current = JSON.parse(localStorage.getItem(key) ?? "{}");
    localStorage.setItem(key, JSON.stringify({ ...current, notifications: { ...current.notifications, enabled: false } }));
  });
  await page.reload();
  const skip = page.getByText("Skip setup", { exact: true });
  await skip.waitFor({ timeout: 30000 }).then(() => skip.click()).catch(() => {});
  const alertsRow = page.getByText("Alerts", { exact: true }).first();
  const allowPlugin = page.getByTestId("plugin-execution-approval-allow");
  const deadline = Date.now() + 60000;
  let row = false;
  while (Date.now() < deadline) {
    if (await allowPlugin.isVisible().catch(() => false)) {
      const before = await page.evaluate(() => ({
        plugin: document.querySelector('[data-testid="plugin-execution-approval-plugin"]')?.textContent ?? null,
        progress: document.querySelector('[data-testid="plugin-execution-approval-progress"]')?.textContent ?? null,
      })).catch(() => null);
      await allowPlugin.click();
      await page.waitForFunction((previous) => {
        if (!document.querySelector('[data-testid="plugin-execution-approval-allow"]')) return true;
        const plugin = document.querySelector('[data-testid="plugin-execution-approval-plugin"]')?.textContent ?? null;
        const progress = document.querySelector('[data-testid="plugin-execution-approval-progress"]')?.textContent ?? null;
        return !previous || plugin !== previous.plugin || progress !== previous.progress;
      }, before, { timeout: 5000 }).catch(() => {});
      continue;
    }
    if (await alertsRow.isVisible().catch(() => false)) { row = true; break; }
    const remaining = Math.max(1, deadline - Date.now());
    const found = await alertsRow.or(allowPlugin).first().waitFor({ state: "visible", timeout: remaining }).then(() => true, () => false);
    if (!found) break;
  }
  await page.screenshot({ path: join(evidence, "01-desktop-loaded.png") });
  record("Alerts row renders in the desktop app", row);
  const platform = await page.evaluate(() => window.paseoDesktop?.platform ?? null);
  record("desktop bridge reports win32", platform === "win32", String(platform));
  await delay(7000); // presence + prewarm (claims the window, starts the helper)
  // Playwright's session pins document.hasFocus() to true (focus emulation). Detach it; use raw CDP from here on.
  await browser.close();
  browser = undefined;

  const appWindows = windowsOf(app.pid);
  for (const w of appWindows) ps(`${WIN32}\n[void][W]::ShowWindow([IntPtr]${w.hwnd}, 6)`); // SW_MINIMIZE
  await delay(1500);
  const focus = await cdpEval("({ visible: document.visibilityState, focused: document.hasFocus() })");
  record("app is in the background", !(focus.visible === "visible" && focus.focused), JSON.stringify({ ...focus, minimized: appWindows.map((w) => w.title) }));

  const run = await cli(["run", "--provider", "e2e-stub", "--cwd", home, "--wait-timeout", "15s", "error: desktop-floating-check"], 40000);
  let card;
  for (let i = 0; i < 40 && !card; i++) {
    await delay(500);
    for (const pid of helperPids().filter((p) => !before.has(p))) {
      card = windowsOf(pid).find((w) => w.rect[2] - w.rect[0] > 50 && w.rect[3] - w.rect[1] > 30);
      if (card) { card.pid = pid; break; }
    }
  }
  await delay(800);
  if (card) {
    const file = join(evidence, "02-floating-card.png").replace(/'/g, "''");
    ps(`${WIN32}\nAdd-Type -AssemblyName System.Drawing
$w=${card.rect[2] - card.rect[0]}; $h=${card.rect[3] - card.rect[1]}; $bmp=New-Object System.Drawing.Bitmap $w,$h; $g=[System.Drawing.Graphics]::FromImage($bmp)
$dc=$g.GetHdc(); [void][W]::PrintWindow([IntPtr]${card.hwnd}, $dc, 2); $g.ReleaseHdc($dc); $bmp.Save('${file}'); $g.Dispose(); $bmp.Dispose()`);
  }
  record("agent error shows a floating card on the desktop", !!card, card ? `helper ${card.pid} rect ${card.rect}` : `run exit ${run.code}`);
  const toasts = await cdpEval(`document.querySelectorAll('[role="region"][aria-label="Alerts"] [role="status"]').length`);
  record("no in-app toast while the floating card is shown", toasts === 0, `toasts ${toasts}`);

  if (card) {
    const [l, t, r, b] = card.rect;
    // Real input: a synthetic PostMessage is ignored by WPF and would not grant the helper foreground rights.
    let clicked;
    const tries = [];
    for (let i = 0; i < 20 && clicked !== "clicked"; i++) {
      if (i) await delay(500);
      clicked = ps(`${WIN32}\n[W]::Click(${card.hwnd}, ${Math.round((l + r) / 2)}, ${Math.round((t + b) / 2)})`);
      if (!tries.includes(clicked)) tries.push(clicked);
    }
    record("real mouse click lands on the floating card", clicked === "clicked", tries.join(" -> "));
    let front = false;
    for (let i = 0; i < 20 && !front; i++) { await delay(250); front = foregroundPid() === app.pid; }
    await delay(1500);
    const url = await cdpEval("location.href");
    screenshot(join(evidence, "03-after-card-click.png"));
    record("clicking the card brings the app to the front", front, `foreground pid ${foregroundPid()} app ${app.pid}`);
    record("clicking the card opens the agent's workspace", /\/workspace\//.test(url), url);
  }
} catch (error) {
  record("harness", false, error.stack ?? String(error));
} finally {
  await browser?.close().catch(() => {});
  if (app?.pid) { try { execFileSync("taskkill.exe", ["/PID", String(app.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }); } catch {} }
  await delay(2000);
  // Daemon may be detached from the app tree: stop whatever still listens on our port.
  try { ps(`Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }`); } catch {}
  for (const pid of helperPids().filter((p) => !before.has(p))) { try { process.kill(pid); } catch {} }
  await delay(1000);
  await rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {});
  await rm(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {});
  await writeFile(join(evidence, "results.json"), JSON.stringify(results, null, 2));
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed. Evidence: ${evidence}`);
  process.exitCode = failed.length ? 1 : 0;
}
