import { spawnProcess } from "@getpaseo/plugin/server";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DaemonServerId } from "../../shared/ids";
import { readDaemonServerId } from "../daemon-id";
import type { FloatingDriver } from "./driver";
import { createHelperDriver, type HelperChild } from "./helper-driver";
import { MAC_HELPER_JS } from "./helper-sources.generated";
import { toHexColor } from "./protocol";

export function spawnMacHelper(script: string): ChildProcessWithoutNullStreams {
  return spawnProcess("/usr/bin/osascript", ["-l", "JavaScript", script], { stdio: "pipe", cwd: tmpdir() });
}

export interface MacDriverDeps {
  spawn?: (script: string) => HelperChild;
  daemonId?: () => Promise<DaemonServerId | null>;
}

export function createMacDriver({ spawn = spawnMacHelper, daemonId = readDaemonServerId }: MacDriverDeps = {}): FloatingDriver {
  const driver = createHelperDriver((directory) => {
    const script = join(directory, "mac-card.js");
    writeFileSync(script, MAC_HELPER_JS);
    return spawn(script);
  });
  return {
    ...driver,
    toColor: toHexColor,
    /**
     * Without Screen Recording permission the helper cannot find a window by its title token and accepts any Paseo
     * Desktop on this Mac, so the only proof that the claiming window is here is that its Desktop runs this daemon.
     */
    async capture({ token, desktopDaemonId }) {
      if (!desktopDaemonId || desktopDaemonId !== await daemonId()) return { ok: false, reason: "no-window" };
      return driver.capture(token);
    },
  };
}
