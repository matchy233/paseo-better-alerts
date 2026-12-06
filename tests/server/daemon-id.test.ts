import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { readDaemonServerId } from "../../server/daemon-id";

const dirs: string[] = [];
async function home(serverId?: string) {
  const dir = await mkdtemp(join(tmpdir(), "daemon-id-"));
  dirs.push(dir);
  if (serverId !== undefined) await writeFile(join(dir, "server-id"), serverId);
  return dir;
}
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

it("reads the server id the daemon stored in PASEO_HOME, trimmed", async () => {
  expect(await readDaemonServerId({ env: { PASEO_HOME: await home("srv_abc123\n") }, homedir: "/unused" })).toBe("srv_abc123");
});

it("falls back to ~/.paseo when PASEO_HOME is not set", async () => {
  const user = await home();
  await mkdir(join(user, ".paseo"));
  await writeFile(join(user, ".paseo", "server-id"), "srv_default\n");
  expect(await readDaemonServerId({ env: {}, homedir: user })).toBe("srv_default");
});

it("prefers the PASEO_SERVER_ID override, as the daemon does", async () => {
  expect(await readDaemonServerId({ env: { PASEO_SERVER_ID: " srv_env ", PASEO_HOME: await home("srv_file") }, homedir: "/unused" })).toBe("srv_env");
});

it.each([["missing file", undefined], ["empty file", " \n"]])("is null for a %s", async (_name, content) => {
  expect(await readDaemonServerId({ env: { PASEO_HOME: await home(content) }, homedir: "/unused" })).toBeNull();
});

it("is null when PASEO_HOME does not exist", async () => {
  expect(await readDaemonServerId({ env: { PASEO_HOME: "/nonexistent/paseo-home" }, homedir: "/unused" })).toBeNull();
});
