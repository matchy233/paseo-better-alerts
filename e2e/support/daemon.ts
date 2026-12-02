import { execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

export const BETTER_ALERTS_PLUGIN_ID = "paseo-better-alerts";
export const STUB_PROVIDER_PLUGIN_ID = "e2e-stub-provider";
export const STUB_PROVIDER_ID = "e2e-stub";
export const STUB_PROVIDER_LABEL = "E2e-stub";

export const E2E_PROJECTS = {
  alpha: "alpha-app",
  beta: "beta-lib",
} as const;

const STARTUP_TIMEOUT_SECONDS = 60;
const HTTP_POLL_INTERVAL_MS = 250;
const HTTP_READY_TIMEOUT_MS = 20_000;
const RM_RETRIES = 8;
const RM_RETRY_DELAY_MS = 250;
const RESERVED_PORTS = new Set([6767, 6768]);

const SCRUBBED_ENV_PREFIXES = ["PASEO_", "ELECTRON_"] as const;
const SCRUBBED_ENV_KEYS = [
  "CLAUDE_CONFIG_DIR",
  "CODEX_HOME",
  "PI_CODING_AGENT_DIR",
  "OPENCODE_DATA_DIR",
  "OPENCODE_CONFIG_DIR",
  "GROK_HOME",
  "MUSE_HOME",
  "ANTIGRAVITY_HOME",
  "CURSOR_TOKEN",
  "CURSOR_SESSION_TOKEN",
] as const;

export interface CliResult {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

export interface IsolatedDaemon {
  readonly baseUrl: string;
  readonly host: string;
  readonly cli: string;
  readonly home: string;
  readonly paseoHome: string;
  readonly env: NodeJS.ProcessEnv;
  readonly alphaProjectDir: string;
  readonly betaProjectDir: string;
  readonly beepWavPath: string;
  runCli(args: readonly string[], timeoutMs?: number): Promise<CliResult>;
  runCliChecked(args: readonly string[], label: string, timeoutMs?: number): Promise<CliResult>;
  triggerStubAgent(prompt: string, options?: { cwd?: string; waitTimeout?: string }): Promise<CliResult>;
  stop(): Promise<void>;
}

function quoteWinCmdArg(arg: string): string {
  return `"${arg.replace(/"/g, '\\"')}"`;
}

function spawnCliCommand(
  cli: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
): ReturnType<typeof spawn> {
  if (process.platform === "win32" && /\.(cmd|bat)$/i.test(cli)) {
    const commandLine = [quoteWinCmdArg(cli), ...args.map(quoteWinCmdArg)].join(" ");
    return spawn(process.env["ComSpec"] ?? "cmd.exe", ["/d", "/s", "/c", `"${commandLine}"`], {
      env,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      windowsVerbatimArguments: true,
    });
  }
  return spawn(cli, [...args], {
    env,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
}

async function runCliWithEnv(
  cli: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  timeoutMs = 60_000,
): Promise<CliResult> {
  return new Promise((resolve, reject) => {
    const child = spawnCliCommand(cli, args, env);
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      killProcessTree(child.pid);
    }, timeoutMs);
    child.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (timedOut) {
        resolve({ code: -1, stdout, stderr: `${stderr}\nCommand timed out after ${timeoutMs}ms`.trim() });
        return;
      }
      resolve({ code, stdout, stderr });
    });
  });
}

async function runCliCheckedWithEnv(
  cli: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  label: string,
  timeoutMs = 60_000,
): Promise<CliResult> {
  const result = await runCliWithEnv(cli, args, env, timeoutMs);
  if (result.code !== 0) {
    throw new Error(`${label} failed (exit ${String(result.code)}):\n${result.stderr || result.stdout}`);
  }
  return result;
}

async function allocateFreePort(): Promise<number> {
  for (let attempt = 0; attempt < 16; attempt += 1) {
    const port = await new Promise<number>((resolve, reject) => {
      const server = NodeNet.createServer();
      server.unref();
      server.on("error", reject);
      server.listen(0, "127.0.0.1", () => {
        const addr = server.address();
        if (addr === null || typeof addr === "string") {
          server.close(() => reject(new Error("Failed to allocate an ephemeral TCP port.")));
          return;
        }
        const allocated = addr.port;
        server.close((err) => (err ? reject(err) : resolve(allocated)));
      });
    });
    if (!RESERVED_PORTS.has(port)) return port;
  }
  throw new Error("Could not allocate a non-reserved ephemeral TCP port.");
}

function resolveCliPath(repoRoot: string): string {
  const override = process.env["PASEO_E2E_CLI"]?.trim();
  if (override) return override;
  const binName = process.platform === "win32" ? "paseo.cmd" : "paseo";
  const localBin = NodePath.join(repoRoot, "node_modules", ".bin", binName);
  if (!existsSync(localBin)) {
    throw new Error(`Paseo CLI not found at ${localBin}`);
  }
  return localBin;
}

function buildIsolatedEnv(dirs: {
  readonly tempRoot: string;
  readonly home: string;
  readonly paseoHome: string;
}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of Object.keys(env)) {
    if (SCRUBBED_ENV_PREFIXES.some((prefix) => key.toUpperCase().startsWith(prefix))) {
      delete env[key];
    }
  }
  for (const key of SCRUBBED_ENV_KEYS) delete env[key];
  env["HOME"] = dirs.home;
  env["USERPROFILE"] = dirs.home;
  env["PASEO_HOME"] = dirs.paseoHome;
  env["APPDATA"] = NodePath.join(dirs.tempRoot, "appdata");
  env["LOCALAPPDATA"] = NodePath.join(dirs.tempRoot, "localappdata");
  env["XDG_DATA_HOME"] = NodePath.join(dirs.tempRoot, "xdg-data");
  env["XDG_CONFIG_HOME"] = NodePath.join(dirs.tempRoot, "xdg-config");
  return env;
}

function createSilentWavBuffer(): Buffer {
  const sampleRate = 8000;
  const numSamples = 800;
  const dataSize = numSamples * 2;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write("RIFF", 0, "ascii");
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write("WAVE", 8, "ascii");
  buffer.write("fmt ", 12, "ascii");
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36, "ascii");
  buffer.writeUInt32LE(dataSize, 40);
  return buffer;
}

async function createTempLayout(tempRoot: string) {
  const home = NodePath.join(tempRoot, "home");
  const paseoHome = NodePath.join(tempRoot, "paseo");
  const alphaProjectDir = NodePath.join(home, "projects", E2E_PROJECTS.alpha);
  const betaProjectDir = NodePath.join(home, "projects", E2E_PROJECTS.beta);
  const fixturesDir = NodePath.join(tempRoot, "fixtures");
  const extraDirs = ["appdata", "localappdata", "xdg-data", "xdg-config"].map((name) =>
    NodePath.join(tempRoot, name),
  );
  await Promise.all([
    mkdir(home, { recursive: true }),
    mkdir(paseoHome, { recursive: true }),
    mkdir(alphaProjectDir, { recursive: true }),
    mkdir(betaProjectDir, { recursive: true }),
    mkdir(fixturesDir, { recursive: true }),
    ...extraDirs.map((dir) => mkdir(dir, { recursive: true })),
  ]);
  const beepWavPath = NodePath.join(fixturesDir, "beep.wav");
  await writeFile(beepWavPath, createSilentWavBuffer());
  return { home, paseoHome, alphaProjectDir, betaProjectDir, beepWavPath };
}

async function writeDaemonConfig(paseoHome: string, host: string): Promise<void> {
  const config = {
    version: 1,
    daemon: {
      listen: host,
      mcp: { enabled: false },
      relay: { enabled: false },
    },
    pluginsEnabled: true,
    features: {
      webUi: { enabled: true },
    },
  };
  await writeFile(NodePath.join(paseoHome, "config.json"), JSON.stringify(config, null, 2), "utf8");
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForHttpReady(baseUrl: string): Promise<void> {
  const deadline = Date.now() + HTTP_READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(baseUrl);
      if (response.ok) return;
    } catch {
      // Daemon HTTP server is still binding.
    }
    await sleep(HTTP_POLL_INTERVAL_MS);
  }
  throw new Error(`Isolated daemon did not become HTTP-ready at ${baseUrl}`);
}

interface PluginListEntry {
  readonly id?: unknown;
  readonly status?: unknown;
  readonly error?: unknown;
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function extractPluginEntries(parsed: unknown): readonly PluginListEntry[] {
  if (Array.isArray(parsed)) return parsed.filter(isObjectRecord);
  if (isObjectRecord(parsed) && Array.isArray(parsed["data"])) {
    return parsed["data"].filter(isObjectRecord);
  }
  return [];
}

async function verifyPluginRunning(
  cli: string,
  paseoHome: string,
  env: NodeJS.ProcessEnv,
  pluginId: string,
): Promise<void> {
  const result = await runCliCheckedWithEnv(
    cli,
    ["plugin", "ls", "--json", "--home", paseoHome],
    env,
    `paseo plugin ls (${pluginId})`,
  );
  const parsed: unknown = JSON.parse(result.stdout);
  const entry = extractPluginEntries(parsed).find((item) => item.id === pluginId);
  if (!entry) {
    throw new Error(`Plugin ${pluginId} missing from plugin ls output: ${result.stdout}`);
  }
  if (entry.status !== "running" || (typeof entry.error === "string" && entry.error.length > 0)) {
    throw new Error(`Plugin ${pluginId} is not healthy: ${JSON.stringify(entry)}`);
  }
}

async function readDaemonPid(paseoHome: string): Promise<number | null> {
  for (const name of ["daemon.pid", "paseo.pid"]) {
    try {
      const raw = (await readFile(NodePath.join(paseoHome, name), "utf8")).trim();
      const pid = Number.parseInt(raw, 10);
      if (Number.isInteger(pid) && pid > 0) return pid;
    } catch {
      // Pid file absent or named differently.
    }
  }
  return null;
}

function killProcessTree(pid: number | undefined): void {
  if (pid === undefined || !Number.isInteger(pid) || pid <= 0) return;
  try {
    process.kill(pid, 0);
  } catch {
    return;
  }
  if (process.platform === "win32") {
    try {
      execFileSync("taskkill.exe", ["/PID", String(pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore",
      });
      return;
    } catch {
      // Fall through to process.kill.
    }
  }
  try {
    process.kill(pid, "SIGKILL");
  } catch {
    // Process exited concurrently.
  }
}

async function removeTempRootWithRetry(tempRoot: string): Promise<void> {
  for (let attempt = 0; attempt < RM_RETRIES; attempt += 1) {
    try {
      await rm(tempRoot, { recursive: true, force: true });
      return;
    } catch (error) {
      if (attempt === RM_RETRIES - 1) throw error;
      await sleep(RM_RETRY_DELAY_MS);
    }
  }
}

export async function startIsolatedDaemon(repoRoot = process.cwd()): Promise<IsolatedDaemon> {
  const tempRoot = await mkdtemp(NodePath.join(NodeOS.tmpdir(), "better-alerts-e2e-"));
  const { home, paseoHome, alphaProjectDir, betaProjectDir, beepWavPath } = await createTempLayout(tempRoot);
  const env = buildIsolatedEnv({ tempRoot, home, paseoHome });
  const cli = resolveCliPath(repoRoot);
  const port = await allocateFreePort();
  const host = `127.0.0.1:${port}`;
  const baseUrl = `http://${host}`;
  const stubPluginDir = NodePath.resolve(repoRoot, "e2e", "support", "stub-provider");
  let knownPid: number | null = null;

  const runCli = (args: readonly string[], timeoutMs = 60_000) =>
    runCliWithEnv(cli, [...args, "--home", paseoHome], env, timeoutMs);

  const runCliChecked = (args: readonly string[], label: string, timeoutMs = 60_000) =>
    runCliCheckedWithEnv(cli, [...args, "--home", paseoHome], env, label, timeoutMs);

  const stop = async () => {
    try {
      knownPid ??= await readDaemonPid(paseoHome);
      await runCliWithEnv(cli, ["daemon", "stop", "--home", paseoHome, "--force"], env, 15_000).catch(
        () => undefined,
      );
      if (knownPid !== null) killProcessTree(knownPid);
    } finally {
      await removeTempRootWithRetry(tempRoot);
    }
  };

  try {
    await writeDaemonConfig(paseoHome, host);
    await runCliCheckedWithEnv(
      cli,
      ["daemon", "start", "--home", paseoHome, "--timeout", String(STARTUP_TIMEOUT_SECONDS)],
      env,
      "paseo daemon start",
      90_000,
    );
    knownPid = await readDaemonPid(paseoHome);
    await waitForHttpReady(baseUrl);

    for (const [title, projectDir] of [
      [E2E_PROJECTS.alpha, alphaProjectDir],
      [E2E_PROJECTS.beta, betaProjectDir],
    ] as const) {
      await runCliChecked(
        ["workspace", "create", "--isolation", "local", "--path", projectDir, "--title", title, "--json"],
        `paseo workspace create (${title})`,
      );
    }

    await runCliChecked(["plugin", "install", stubPluginDir, "--json"], "paseo plugin install (stub)", 120_000);
    await verifyPluginRunning(cli, paseoHome, env, STUB_PROVIDER_PLUGIN_ID);

    await runCliChecked(["plugin", "install", repoRoot, "--json"], "paseo plugin install (better-alerts)", 120_000);
    await verifyPluginRunning(cli, paseoHome, env, BETTER_ALERTS_PLUGIN_ID);

    return {
      baseUrl,
      host,
      cli,
      home,
      paseoHome,
      env,
      alphaProjectDir,
      betaProjectDir,
      beepWavPath,
      runCli,
      runCliChecked,
      triggerStubAgent(prompt, options = {}) {
        const cwd = options.cwd ?? alphaProjectDir;
        const waitTimeout = options.waitTimeout ?? "15s";
        return runCli(
          ["run", "--provider", STUB_PROVIDER_ID, "--cwd", cwd, "--wait-timeout", waitTimeout, prompt],
          30_000,
        );
      },
      stop,
    };
  } catch (error) {
    await stop();
    throw error;
  }
}
