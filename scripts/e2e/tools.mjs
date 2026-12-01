// Installs and loads the tools both e2e scripts need: Playwright, the stock Paseo CLI, and the stock client.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const CLI_VERSION = "0.18.1";

export async function ensureTools(scratch) {
  if (!existsSync(join(scratch, "node_modules/@getpaseo/cli")) || !existsSync(join(scratch, "node_modules/playwright"))) {
    console.log("Installing stock CLI/client and playwright into", scratch);
    execFileSync("npm", ["install", "--prefix", scratch, "--no-audit", "--no-fund",
      `@getpaseo/cli@${CLI_VERSION}`, `@getpaseo/client@${CLI_VERSION}`, "playwright"], { stdio: "inherit", shell: true });
  }
  const req = createRequire(join(scratch, "package.json"));
  const playwright = await import(pathToFileURL(req.resolve("playwright")).href);
  const { chromium } = playwright.chromium ? playwright : playwright.default;
  const { DaemonClient } = await import(pathToFileURL(req.resolve("@getpaseo/client/internal/daemon-client")).href);
  const cliBin = join(scratch, "node_modules/@getpaseo/cli/bin/paseo");
  return { chromium, DaemonClient, cliBin };
}
