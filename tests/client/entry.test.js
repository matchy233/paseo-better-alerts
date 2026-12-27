import { afterEach, expect, it, vi } from "vitest";
import contribute from "../../index.client";
import { mountedWindow } from "../../client/mounted-window";

const platform = vi.hoisted(() => ({ OS: "macos" }));
vi.mock("react-native", () => ({ Platform: platform }));
vi.mock("@getpaseo/plugin/client", () => ({ getPaseoClient: vi.fn() }));

afterEach(() => vi.unstubAllGlobals());

it.each([
  ["web", ["better-alerts"], ["alerts"], ["host"]],
  ["macos", ["better-alerts"], ["alerts"], []],
  ["windows", ["better-alerts"], ["alerts"], []],
  ["linux", ["better-alerts"], ["alerts"], []],
  ["ios", [], [], []],
  ["android", [], [], []],
])("registers settings, sidebar and delivery hosts on %s", (os, settings, sidebar, hosts) => {
  platform.OS = os;
  if (os === "web") {
    vi.stubGlobal("window", new EventTarget());
    vi.stubGlobal("document", new EventTarget());
  }
  const screens = new Set();
  const footer = new Set();
  const advertisedHosts = [];
  const register = (items) => ({ id }) => {
    items.add(id);
    return () => items.delete(id);
  };
  const cleanup = contribute({
    async rpc(contract, input) {
      if (contract.name === "alerts.report-client") advertisedHosts.push(...input.hostIds);
      return {};
    },
    subscribe: () => Object.assign(() => {}, { ready: Promise.resolve() }),
    addSettingsScreen: register(screens),
    addSidebarFooterItem: register(footer),
    addScreen: () => () => {},
    addCommandCenterItem: () => () => {},
  });
  try {
    expect([...screens]).toEqual(settings);
    expect([...footer]).toEqual(sidebar);
    mountedWindow().publishHosts([{ hostId: "host", label: "Host", status: "online" }]);
    expect(advertisedHosts).toEqual(hosts);
  } finally {
    mountedWindow().publishHosts([]);
    cleanup();
  }
  expect(screens.size).toBe(0);
  expect(footer.size).toBe(0);
});
