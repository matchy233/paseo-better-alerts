import { expect, it, vi } from "vitest";
import { claimLocalWindow, type LocalClaimPort } from "../../../client/runtime/local-claim";

function fixture(overrides: Partial<LocalClaimPort> = {}) {
  const port = {
    desktopPlatform: vi.fn<LocalClaimPort["desktopPlatform"]>().mockReturnValue("darwin"),
    desktopDaemonId: vi.fn<LocalClaimPort["desktopDaemonId"]>().mockResolvedValue("srv_mine"),
    serverDaemonId: vi.fn<LocalClaimPort["serverDaemonId"]>().mockResolvedValue("srv_mine"),
    claim: vi.fn<LocalClaimPort["claim"]>().mockResolvedValue({ ok: true }),
    ...overrides,
  } satisfies LocalClaimPort;
  return port;
}

it("claims on macOS when the window's own daemon is the plugin server's daemon", async () => {
  const port = fixture();
  expect(await claimLocalWindow(port)).toEqual({ ok: true });
  expect(port.claim).toHaveBeenCalledOnce();
});

it("passes the claim failure through when the daemons match", async () => {
  const port = fixture({ claim: vi.fn().mockResolvedValue({ ok: false, reason: "helper-failed" }) });
  expect(await claimLocalWindow(port)).toEqual({ ok: false, reason: "helper-failed" });
});

it("does not claim on macOS when the plugin server belongs to another machine's daemon", async () => {
  const port = fixture({ serverDaemonId: vi.fn().mockResolvedValue("srv_other") });
  expect(await claimLocalWindow(port)).toEqual({ ok: false, reason: "no-window" });
  expect(port.claim).not.toHaveBeenCalled();
});

it.each([
  ["the desktop daemon id is missing", { desktopDaemonId: vi.fn().mockResolvedValue(null) }],
  ["the desktop daemon id is empty", { desktopDaemonId: vi.fn().mockResolvedValue("") }],
  ["reading the desktop daemon id throws", { desktopDaemonId: vi.fn().mockRejectedValue(new Error("no bridge")) }],
  ["the server daemon id is unreadable", { serverDaemonId: vi.fn().mockResolvedValue(null) }],
  ["the server daemon id is empty", { serverDaemonId: vi.fn().mockResolvedValue("") }],
  ["the server daemon id RPC fails", { serverDaemonId: vi.fn().mockRejectedValue(new Error("rpc")) }],
  ["both ids are missing", { desktopDaemonId: vi.fn().mockResolvedValue(null), serverDaemonId: vi.fn().mockResolvedValue(null) }],
] as const)("does not claim on macOS when %s", async (_name, overrides) => {
  const port = fixture(overrides);
  expect(await claimLocalWindow(port)).toEqual({ ok: false, reason: "no-window" });
  expect(port.claim).not.toHaveBeenCalled();
});

it.each(["win32", "linux", null])("claims by window title without comparing daemons on %s", async (platform) => {
  const port = fixture({
    desktopPlatform: vi.fn().mockReturnValue(platform),
    desktopDaemonId: vi.fn().mockRejectedValue(new Error("must not be read")),
    serverDaemonId: vi.fn().mockRejectedValue(new Error("must not be read")),
  });
  expect(await claimLocalWindow(port)).toEqual({ ok: true });
  expect(port.claim).toHaveBeenCalledOnce();
  expect(port.desktopDaemonId).not.toHaveBeenCalled();
  expect(port.serverDaemonId).not.toHaveBeenCalled();
});
