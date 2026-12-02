import { expect, it, vi } from "vitest";
import { mountedWindow } from "../../client/mounted-window";
import { alertsWindow, joinWindow, type WindowPeer } from "../../client/window";
import { hostId } from "../ids";

const onlineHost = { hostId: hostId("h1"), label: "Workstation", status: "online" };
const secondHost = { hostId: hostId("h2"), label: "Remote", status: "offline" };

function fakePeer(): WindowPeer {
  return {
    rank: () => null,
    syncRole: vi.fn(),
    setHosts: vi.fn(),
    showFloating: vi.fn(async () => null),
    openSettings: vi.fn(),
    settings: { read: vi.fn(async () => null), write: vi.fn(async () => true) },
    composers: vi.fn(() => []),
  };
}

it("shares one mounted window slot per global scope and isolates separate scopes", () => {
  const scope = {};
  const first = mountedWindow(scope);
  expect(mountedWindow(scope)).toBe(first);
  expect(mountedWindow({})).not.toBe(first);
  expect(first.theme).toBeNull();
  expect(first.toast).toBeNull();
  expect(first.hosts()).toBeNull();
});

it("keeps notifying healthy host listeners even if another listener throws", () => {
  const mounted = mountedWindow({});
  const healthy = vi.fn();
  const stopBroken = mounted.onHosts(() => {
    throw new Error("boom");
  });
  mounted.onHosts(healthy);

  mounted.publishHosts([onlineHost]);
  expect(mounted.hosts()).toEqual([onlineHost]);
  expect(healthy).toHaveBeenCalledWith([onlineHost]);

  stopBroken();
  mounted.publishHosts([secondHost]);
  expect(healthy).toHaveBeenCalledTimes(2);
  expect(healthy).toHaveBeenLastCalledWith([secondHost]);
});

it("delivers initial and updated hosts to joined peers and stops after leaving", () => {
  const scope = {};
  const shared = alertsWindow(scope);
  const mounted = mountedWindow(scope);
  const early = fakePeer();
  const leaveEarly = joinWindow(shared, mounted, early);

  mounted.publishHosts([onlineHost]);
  const late = fakePeer();
  const leaveLate = joinWindow(shared, mounted, late);

  expect(early.setHosts).toHaveBeenCalledTimes(1);
  expect(early.setHosts).toHaveBeenLastCalledWith([onlineHost]);
  expect(late.setHosts).toHaveBeenCalledTimes(1);
  expect(late.setHosts).toHaveBeenLastCalledWith([onlineHost]);

  leaveEarly();
  mounted.publishHosts([secondHost]);
  expect(early.setHosts).toHaveBeenCalledTimes(1);
  expect(late.setHosts).toHaveBeenCalledTimes(2);
  expect(late.setHosts).toHaveBeenLastCalledWith([secondHost]);

  leaveLate();
  mounted.publishHosts([]);
  expect(late.setHosts).toHaveBeenCalledTimes(2);
});
