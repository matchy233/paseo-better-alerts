import { createHash } from "node:crypto";
import { homedir, hostname, platform } from "node:os";

export interface Machine {
  hostname: string;
  platform: string;
  homedir: string;
}

export function daemonKey(machine: Machine): string {
  const source = JSON.stringify([machine.hostname, machine.platform, machine.homedir]);
  return createHash("sha256").update(source).digest("hex").slice(0, 16);
}

export function localDaemonKey(): string {
  return daemonKey({ hostname: hostname(), platform: platform(), homedir: homedir() });
}
