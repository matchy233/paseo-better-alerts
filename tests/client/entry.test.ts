import { afterEach, beforeEach, expect, it, vi } from "vitest";

const platform = vi.hoisted(() => ({ OS: "web" }));
const contributeAlerts = vi.hoisted(() => vi.fn());
vi.mock("react-native", () => ({ Platform: platform }));
vi.mock("../../client/contribute", () => ({ contributeAlerts }));

import contribute from "../../index.client";

const throwing = () =>
  new Proxy({}, { get() { throw new Error("client touched"); } }) as unknown as Parameters<typeof contribute>[0];

beforeEach(() => {
  vi.useFakeTimers();
  contributeAlerts.mockReset();
});
afterEach(() => vi.useRealTimers());

it.each(["android", "ios"])("does nothing on %s", (os) => {
  platform.OS = os;
  const cleanup = contribute(throwing());
  expect(contributeAlerts).not.toHaveBeenCalled();
  expect(typeof cleanup).toBe("function");
  expect(() => cleanup()).not.toThrow();
  expect(vi.getTimerCount()).toBe(0);
});

it("runs the contributions on web and returns their cleanup", () => {
  platform.OS = "web";
  const cleanup = vi.fn();
  contributeAlerts.mockReturnValue(cleanup);
  const client = throwing();
  expect(contribute(client)).toBe(cleanup);
  expect(contributeAlerts).toHaveBeenCalledOnce();
  expect(contributeAlerts.mock.calls[0][0]).toBe(client);
});
