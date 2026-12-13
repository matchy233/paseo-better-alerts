import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { DaemonServerIdSchema, type DaemonServerId } from "../shared/ids";

interface DaemonIdSource {
  env: NodeJS.ProcessEnv;
  homedir: string;
}

function paseoHome({ env, homedir }: DaemonIdSource): string {
  const raw = env.PASEO_HOME ?? "~/.paseo";
  return resolve(raw === "~" ? homedir : raw.startsWith("~/") ? join(homedir, raw.slice(2)) : raw);
}

/** Same lookup order as the daemon's own server-id module: PASEO_SERVER_ID, then `<PASEO_HOME>/server-id`. */
export async function readDaemonServerId(source: DaemonIdSource = { env: process.env, homedir: homedir() }): Promise<DaemonServerId | null> {
  const override = source.env.PASEO_SERVER_ID?.trim();
  if (override) return DaemonServerIdSchema.parse(override);
  try {
    return DaemonServerIdSchema.safeParse((await readFile(join(paseoHome(source), "server-id"), "utf8")).trim()).data ?? null;
  } catch {
    return null;
  }
}
