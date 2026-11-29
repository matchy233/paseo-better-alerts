import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const result = spawnSync(process.execPath, ["node_modules/vitest/vitest.mjs", "run", "--disableConsoleIntercept", "tests/smoke/floating-helper.smoke.test.ts"], {
  cwd: root,
  env: { ...process.env, BETTER_ALERTS_SMOKE: "1" },
  stdio: "inherit",
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
