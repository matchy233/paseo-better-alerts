import { spawnProcess } from "@getpaseo/plugin/server";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FloatingDriver } from "./driver";
import { createHelperDriver, type HelperChild } from "./helper-driver";
import { MAC_HELPER_JS } from "./helper-sources.generated";
import { toHexColor } from "./protocol";

export function spawnMacHelper(script: string): ChildProcessWithoutNullStreams {
  return spawnProcess("/usr/bin/osascript", ["-l", "JavaScript", script], { stdio: "pipe", cwd: tmpdir() });
}

export function createMacDriver(spawn: (script: string) => HelperChild = spawnMacHelper): FloatingDriver {
  const driver = createHelperDriver((directory) => {
    const script = join(directory, "mac-card.js");
    writeFileSync(script, MAC_HELPER_JS);
    return spawn(script);
  });
  return { ...driver, toColor: toHexColor };
}
