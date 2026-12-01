// Real-machine e2e for paseo-better-alerts.
// Usage (from any dir): npm run e2e:web [-- --keep]
// Creates a scratch dir in %TEMP%, installs the stock CLI/client + playwright there,
// starts an isolated daemon (never port 6767, never the real Paseo home), installs the
// plugin by path, drives two real Chrome windows, triggers a real agent error, and runs
// the floating-helper reload/remove probe. Evidence goes to <scratch>/evidence.
import assert from "node:assert/strict";
import { execFile, execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { cp, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { ensureTools } from "./tools.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const [checkoutArg, ...flags] = process.argv.slice(2);
const checkout = await realpath(checkoutArg ?? fileURLToPath(new URL("../..", import.meta.url)));
const keep = flags.includes("--keep");
const PLUGIN = "paseo-better-alerts";

const scratch = process.env.E2E_SCRATCH ?? join(tmpdir(), "better-alerts-e2e");
await mkdir(scratch, { recursive: true });
const evidence = join(scratch, "evidence-" + new Date().toISOString().replace(/[:.]/g, "-"));
await mkdir(evidence, { recursive: true });
const { chromium, DaemonClient, cliBin } = await ensureTools(scratch);

const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^PASEO_/i.test(k)));
const results = [];
function record(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
}

async function freeEndpoint() {
  const s = createServer().listen(0, "127.0.0.1");
  await once(s, "listening");
  const { port } = s.address();
  await new Promise((d) => s.close(d));
  return port === 6767 || port === 6768 ? freeEndpoint() : "127.0.0.1:" + port;
}

function cli(daemon, args, timeout = 30_000) {
  return new Promise((done) => execFile(process.execPath, [cliBin, "--host", daemon.host, ...args],
    { env: daemon.env, timeout, windowsHide: true },
    (error, stdout, stderr) => done({ code: error?.code ?? 0, stdout, stderr })));
}

function helperPids() {
  const script = [
    "$ProgressPreference = 'SilentlyContinue'",
    "Get-CimInstance Win32_Process -Filter \"Name = 'powershell.exe'\" | Where-Object {",
    "  $_.ProcessId -ne $PID -and $_.CommandLine -like '*paseo-better-alerts-*'",
    "} | ForEach-Object { $_.ProcessId }",
  ].join("\n");
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  return execFileSync("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
    { encoding: "utf8", windowsHide: true, timeout: 15000 }).trim().split(/\s+/).filter(Boolean).map(Number);
}

async function killTree(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exit = once(child, "exit", { signal: AbortSignal.timeout(10000) }).catch(() => {});
  execFileSync("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
  await exit;
}

const children = [];
const home = join(scratch, "home-" + randomUUID());
let browser;
const preexistingHelpers = new Set(helperPids());
const ourHelpers = () => helperPids().filter((pid) => !preexistingHelpers.has(pid));

try {
  // ---- daemon ----
  await mkdir(home);
  await writeFile(join(home, "config.json"), JSON.stringify({ version: 1, pluginsEnabled: true, features: { webUi: { enabled: true } } }));
  const host = await freeEndpoint();
  const env = { ...clean, PASEO_HOME: home, PASEO_LISTEN: host, PASEO_RELAY_ENABLED: "false" };
  const child = spawn(process.execPath, [cliBin, "daemon", "run", "--home", home], { env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  children.push(child);
  let daemonLog = "";
  for (const s of [child.stdout, child.stderr]) s.on("data", (d) => { daemonLog += d; });
  const daemon = { host, env };
  let up = false;
  for (let i = 0; i < 120 && child.exitCode === null; i++) {
    const st = await cli(daemon, ["status"], 5000);
    if (st.code === 0) { up = true; break; }
    await delay(500);
  }
  if (!up) throw new Error("daemon did not start:\n" + daemonLog.slice(-4000));
  console.log("Isolated daemon at", host, "home", home);

  // ---- install ----
  const add = await cli(daemon, ["plugin", "add", checkout, "--json"], 120_000);
  const ls = await cli(daemon, ["plugin", "ls", PLUGIN, "--json"]);
  const running = add.code === 0 && /running/.test(ls.stdout) && ls.stdout.toLowerCase().includes(JSON.stringify(checkout).slice(1, -1).toLowerCase());
  record("plugin installs by path and reaches running", running, running ? "" : add.stderr + ls.stdout);
  if (!running) throw new Error("plugin not running");

  // ---- browser: two windows ----
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const url = "http://" + host;
  const contexts = [await browser.newContext({ viewport: { width: 1400, height: 900 } }), await browser.newContext({ viewport: { width: 1400, height: 900 } })];
  const pages = [];
  const consoleErrors = [];
  for (const [i, ctx] of contexts.entries()) {
    const page = await ctx.newPage();
    page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(`[${"AB"[i]}] ${m.text()}`); });
    page.on("pageerror", (e) => consoleErrors.push(`[${"AB"[i]}] pageerror ${e.message}`));
    await page.goto(url);
    const skip = page.getByText("Skip setup", { exact: true });
    await skip.waitFor({ timeout: 30_000 }).then(() => skip.click()).catch(() => {});
    pages.push(page);
  }
  const alertsRow = (page) => page.getByText("Alerts", { exact: true }).first();
  let rowsOk = true;
  for (const page of pages) {
    try { await alertsRow(page).waitFor({ timeout: 60_000 }); } catch { rowsOk = false; }
  }
  await pages[0].screenshot({ path: join(evidence, "01-loaded.png") });
  record("Alerts sidebar row renders in both windows", rowsOk);

  const cards = (page) => page.locator('[role="region"][aria-label="Alerts"] [role="status"]').count();
  const counts = async () => Promise.all(pages.map(cards));
  // Let presence + report settle (runtime reconnect tick is 5 s).
  await delay(7000);

  // ---- settings screen ----
  await alertsRow(pages[0]).click();
  let settingsOk = true;
  try { await pages[0].getByText("Test floating alert", { exact: false }).first().waitFor({ timeout: 20_000 }); }
  catch { settingsOk = false; }
  await pages[0].screenshot({ path: join(evidence, "02-settings.png") });
  record("settings screen opens from the Alerts row", settingsOk);
  await pages[0].goBack().catch(() => {});

  // ---- real agent error -> exactly one card across both windows ----
  async function triggerError(label) {
    const before = await counts();
    const run = await cli(daemon, ["run", "--provider", "codex", "--model", "nonexistent-test-model", "--cwd", home, "--wait-timeout", "20s", "Reply with PONG."], 40_000);
    let after = before;
    for (let i = 0; i < 30; i++) {
      await delay(500);
      after = await counts();
      if (after.reduce((a, b) => a + b, 0) > before.reduce((a, b) => a + b, 0)) break;
    }
    await delay(3000);
    after = await counts();
    console.log(`${label}: A ${before[0]}→${after[0]}, B ${before[1]}→${after[1]} (run exit ${run.code})`);
    return { before, after, run };
  }
  const first = await triggerError("agent error");
  const added = first.after[0] - first.before[0] + first.after[1] - first.before[1];
  record("agent error gives exactly one card across two windows", added === 1, `A ${first.before[0]}→${first.after[0]}, B ${first.before[1]}→${first.after[1]}`);
  const winner = first.after[0] > first.before[0] ? 0 : 1;
  await pages[winner].screenshot({ path: join(evidence, "03-card.png") });

  if (added >= 1) {
    const card = pages[winner].locator('[role="region"][aria-label="Alerts"] [role="status"]').last();
    const label = await card.getAttribute("aria-label");
    const beforeUrl = pages[winner].url();
    await card.click();
    await delay(3000);
    const afterUrl = pages[winner].url();
    await pages[winner].screenshot({ path: join(evidence, "04-after-click.png") });
    record("card click navigates to the agent", afterUrl !== beforeUrl && /agent/i.test(afterUrl + (label ?? "")), `${label} | ${beforeUrl} → ${afterUrl}`);
  }

  // ---- command center: mute, event is silent, unmute ----
  async function command(page, title) {
    await page.bringToFront();
    await page.keyboard.press("Control+K");
    await delay(800);
    await page.getByText("Actions", { exact: true }).first().click().catch(() => {});
    await delay(800);
    await page.screenshot({ path: join(evidence, `cmd-actions-${Date.now()}.png`) });
    await page.keyboard.type(title, { delay: 20 });
    await delay(800);
    await page.screenshot({ path: join(evidence, `cmd-${title.replace(/\W+/g, "-")}-${Date.now()}.png`) });
    await page.keyboard.press("Enter");
  }
  // Paseo lists plugin Command Center items only on a route that names a host
  // (app plugins/command-center/registration.tsx); the first-run home page shows none.
  const hostUrl = pages.map((page) => page.url()).find((url) => /\/h\//.test(url));
  record("a window reached a host route for the Command Center checks", Boolean(hostUrl), hostUrl ?? "");
  if (hostUrl && !/\/h\//.test(pages[0].url())) {
    await pages[0].goto(hostUrl);
    await alertsRow(pages[0]).waitFor({ timeout: 60_000 });
    await delay(3000);
  }
  await command(pages[0], "Toggle mute alerts");
  let muteToast = true;
  try { await pages[0].getByText("Alerts muted.").first().waitFor({ timeout: 10_000 }); } catch { muteToast = false; }
  record("Command Center mute shows 'Alerts muted.'", muteToast);
  const muted = await triggerError("muted error");
  const mutedAdded = muted.after[0] - muted.before[0] + muted.after[1] - muted.before[1];
  record("muted: agent error gives no card", mutedAdded === 0, `added ${mutedAdded}`);
  await command(pages[0], "Toggle mute alerts");
  let unmuteToast = true;
  try { await pages[0].getByText("Alerts unmuted.").first().waitFor({ timeout: 10_000 }); } catch { unmuteToast = false; }
  record("Command Center unmute shows 'Alerts unmuted.'", unmuteToast);

  // Floating on web (no desktop bridge) must fail with the not-desktop message, not crash.
  await command(pages[0], "Test floating alert");
  await delay(2000);
  await pages[0].screenshot({ path: join(evidence, "05-test-floating-web.png") });

  const pluginErrors = consoleErrors.filter((e) => /alert|plugin/i.test(e));
  record("no plugin errors in the browser console", pluginErrors.length === 0, pluginErrors.slice(0, 5).join(" | "));
  await browser.close();
  browser = undefined;

  // ---- floating helper through the real daemon, then reload/remove cleanup ----
  const token = randomUUID();
  const standIn = spawn("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-STA", "-File", join(here, "stand-in.ps1"), token], { windowsHide: true });
  children.push(standIn);
  await once(standIn.stdout, "data", { signal: AbortSignal.timeout(15000) });
  const ok = (value, key) => value?.ok === true || value?.[key] === true;
  for (const operation of ["reload", "remove"]) {
    const clientId = randomUUID();
    const client = new DaemonClient({ url: "ws://" + host + "/ws", clientId, clientType: "cli" });
    try {
      await client.connect();
      const sub = client.observePluginRpc(PLUGIN, "alerts.floating-clicks", { clientId });
      sub.subscribe({ snapshot() {}, update() {}, error: (e) => console.log("click stream:", e.message) });
      await Promise.race([sub.ready, delay(15000).then(() => { throw new Error("click stream not ready"); })]);
      const claim = await client.invokePluginRpc(PLUGIN, "alerts.claim-window", { clientId, token });
      const show = await client.invokePluginRpc(PLUGIN, "alerts.show-floating", {
        clientId,
        card: { id: "sample", kind: "completion", badge: "Completed", title: "E2E", body: operation + " check", hostLabel: "Stand-in", target: null },
        theme: { surface: "#222222", border: "#333333", foreground: "#eeeeee", foregroundMuted: "#aaaaaa", accent: "#44cc66" },
        corner: "bottom-right", durationMs: 60000, maxCards: 4,
      });
      const pids = ourHelpers();
      record(`floating: claim + show through the daemon (before ${operation})`, ok(claim, "claimed") && ok(show, "shown") && pids.length === 1,
        `claim ${JSON.stringify(claim)} show ${JSON.stringify(show)} helpers ${pids}`);
      const r = await cli(daemon, ["plugin", operation, PLUGIN, "--json"]);
      let gone = false;
      for (let i = 0; i < 30 && !gone; i++) { await delay(200); gone = pids.every((p) => !ourHelpers().includes(p)); }
      record(`floating helper exits after plugin ${operation}`, r.code === 0 && gone, r.stderr);
      if (operation === "reload") {
        const ls2 = await cli(daemon, ["plugin", "ls", PLUGIN, "--json"]);
        record("plugin is running again after reload", /running/.test(ls2.stdout), ls2.stdout.slice(0, 300));
      }
    } finally {
      await client.close();
    }
  }
  const logs = await cli(daemon, ["plugin", "logs", PLUGIN]);
  await writeFile(join(evidence, "plugin-logs.txt"), logs.stdout + logs.stderr);
  record("no helper processes left", ourHelpers().length === 0, String(ourHelpers()));
} catch (error) {
  record("harness", false, error.stack ?? String(error));
} finally {
  await browser?.close().catch(() => {});
  for (const c of children.reverse()) await killTree(c).catch(() => {});
  if (!keep) await rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {});
  await writeFile(join(evidence, "results.json"), JSON.stringify(results, null, 2));
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed. Evidence: ${evidence}`);
  process.exitCode = failed.length ? 1 : 0;
}
