import { afterEach, beforeEach, expect, it, vi } from "vitest";

const platform = vi.hoisted(() => ({ OS: "web" }));
vi.mock("react-native", () => ({ Platform: platform }));

import { desktopDaemonServerId } from "../../client/web";

const status = { serverId: "srv_dkMAgqgBV_E3", status: "running", listen: "127.0.0.1:6767", hostname: "mac", pid: 1, home: "/h", version: "0.19.1", desktopManaged: true, ownedByDesktop: true, startedAt: "", error: null };

function bridge(invoke: unknown) {
  vi.stubGlobal("window", { paseoDesktop: { platform: "darwin", invoke } });
}

beforeEach(() => { platform.OS = "web"; });
afterEach(() => { vi.unstubAllGlobals(); });

it("reads the serverId of the desktop's own daemon through the preload bridge", async () => {
  const invoke = vi.fn().mockResolvedValue(status);
  bridge(invoke);
  expect(await desktopDaemonServerId()).toBe("srv_dkMAgqgBV_E3");
  expect(invoke).toHaveBeenCalledWith("desktop_daemon_status");
});

it.each([
  ["has no bridge", () => vi.stubGlobal("window", {})],
  ["has no invoke", () => vi.stubGlobal("window", { paseoDesktop: { platform: "darwin" } })],
  ["fails", () => bridge(vi.fn().mockRejectedValue(new Error("boom")))],
  ["throws synchronously", () => bridge(() => { throw new Error("boom"); })],
  ["reports an empty serverId", () => bridge(vi.fn().mockResolvedValue({ ...status, serverId: "" }))],
  ["returns a non-object", () => bridge(vi.fn().mockResolvedValue("nope"))],
  ["returns no serverId", () => bridge(vi.fn().mockResolvedValue({ status: "stopped" }))],
  ["returns a non-string serverId", () => bridge(vi.fn().mockResolvedValue({ serverId: 7 }))],
])("gives null when the desktop %s", async (_name, setup) => {
  setup();
  expect(await desktopDaemonServerId()).toBeNull();
});

it("gives null off web", async () => {
  platform.OS = "ios";
  bridge(vi.fn().mockResolvedValue(status));
  expect(await desktopDaemonServerId()).toBeNull();
});
