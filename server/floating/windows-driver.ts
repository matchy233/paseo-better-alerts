import { spawnProcess } from "@getpaseo/plugin/server";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FloatingDriver } from "./driver";
import { createHelperDriver, type HelperChild } from "./helper-driver";
import { HELPER_PS1, OVERLAY_CORE_CSHARP, OVERLAY_VIEW_CSHARP } from "./helper-sources.generated";
import { toWpfColor } from "./protocol";

export function spawnHelper(script: string): ChildProcessWithoutNullStreams {
  return spawnProcess("powershell.exe", [
    "-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-STA", "-File", script,
  ], { stdio: "pipe", cwd: tmpdir(), windowsHide: true });
}

export function createWindowsDriver(spawn: (script: string) => HelperChild = spawnHelper): FloatingDriver {
  const driver = createHelperDriver((directory) => {
    const script = join(directory, "helper.ps1");
    writeFileSync(join(directory, "core.cs"), OVERLAY_CORE_CSHARP);
    writeFileSync(join(directory, "view.cs"), OVERLAY_VIEW_CSHARP);
    writeFileSync(script, HELPER_PS1);
    return spawn(script);
  });
  return { ...driver, toColor: toWpfColor, capture: ({ token }) => driver.capture(token) };
}
