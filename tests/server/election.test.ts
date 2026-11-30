import { describe, expect, it, vi } from "vitest";
import { createElection, createElectionHandlers } from "../../server/election";

function setup() {
  const election = createElection();
  const controllers = new Map<string, AbortController>();
  const attach = (id: string) => {
    const controller = new AbortController();
    controllers.set(id, controller);
    election.attach(id, controller.signal);
  };
  const report = (id: string, focused = false, hostIds = ["h"]) => election.report({ clientId: id, focused, hostIds });
  const chosen = (...ids: string[]) => ids.filter((id) => election.elect({ clientId: id, hostId: "h" }));
  return { election, controllers, attach, report, chosen };
}

describe("election", () => {
  it("chooses a lone client", () => {
    const { attach, report, chosen } = setup();
    attach("a");
    report("a");
    expect(chosen("a")).toEqual(["a"]);
  });

  it("chooses the longest connected when none was focused", () => {
    const { attach, report, chosen } = setup();
    attach("a");
    attach("b");
    report("b");
    report("a");
    expect(chosen("b", "a")).toEqual(["a"]);
  });

  it("follows focus and ignores unfocused reports", () => {
    const { attach, report, chosen } = setup();
    attach("a");
    attach("b");
    report("a", true);
    report("b", true);
    expect(chosen("a", "b")).toEqual(["b"]);
    report("a", true);
    expect(chosen("a", "b")).toEqual(["a"]);
    report("b", false);
    expect(chosen("a", "b")).toEqual(["a"]);
  });

  it("moves to the other client when the chosen one disconnects", () => {
    const { attach, report, chosen, controllers } = setup();
    attach("a");
    attach("b");
    report("a");
    report("b", true);
    expect(chosen("a", "b")).toEqual(["b"]);
    controllers.get("b")!.abort();
    expect(chosen("a")).toEqual(["a"]);
    controllers.get("a")!.abort();
    attach("a");
    report("a");
    expect(chosen("a")).toEqual(["a"]);
  });

  it("only considers clients that listen to the event's host", () => {
    const { attach, report, chosen } = setup();
    attach("a");
    attach("b");
    report("a");
    report("b", true, ["other"]);
    expect(chosen("a", "b")).toEqual(["a"]);
    const { attach: attach2, report: report2, chosen: chosen2 } = setup();
    attach2("a");
    attach2("b");
    report2("a");
    report2("b", true, []);
    expect(chosen2("a", "b")).toEqual(["a"]);
  });

  it("tells everyone to alert when nobody reported the host", () => {
    const { attach, chosen } = setup();
    attach("a");
    expect(chosen("a", "stranger")).toEqual(["a", "stranger"]);
  });

  it("never chooses an asker that did not attach", () => {
    const { attach, report, chosen } = setup();
    attach("a");
    report("a");
    expect(chosen("a", "stranger")).toEqual(["a"]);
  });

  it("ignores reports from clients that are not attached", () => {
    const { attach, report, chosen, controllers } = setup();
    report("ghost", true);
    attach("a");
    report("a");
    expect(chosen("a", "ghost")).toEqual(["a"]);
    attach("b");
    controllers.get("b")!.abort();
    report("b", true);
    expect(chosen("a", "b")).toEqual(["a"]);
  });

  it("keeps a client registered when an older attach of the same id aborts", () => {
    const { attach, report, chosen, controllers, election } = setup();
    attach("a");
    const old = controllers.get("a")!;
    attach("a");
    report("a");
    old.abort();
    expect(chosen("a")).toEqual(["a"]);
    expect(election.elect({ clientId: "z", hostId: "h" })).toBe(false);
  });

  it("starts a re-attached client with no hosts and no focus", () => {
    const { attach, report, chosen } = setup();
    attach("a");
    attach("b");
    report("a");
    report("b", true);
    attach("b");
    expect(chosen("a", "b")).toEqual(["a"]);
    report("b", true);
    expect(chosen("a", "b")).toEqual(["b"]);
  });

  it("registers nothing for an aborted signal", () => {
    const { election } = setup();
    const controller = new AbortController();
    controller.abort();
    election.attach("a", controller.signal);
    election.report({ clientId: "a", focused: true, hostIds: ["h"] });
    expect(election.elect({ clientId: "a", hostId: "h" })).toBe(true);
    expect(election.elect({ clientId: "b", hostId: "h" })).toBe(true);
  });
});

describe("election handlers", () => {
  it("registers the client and pushes one event per registration", () => {
    const election = createElection();
    const handlers = createElectionHandlers(election);
    const push = vi.fn().mockResolvedValue(undefined);
    const signal = new AbortController().signal;
    expect(handlers.presence({ clientId: "a" }, { push, signal })).toBeUndefined();
    handlers.presence({ clientId: "a" }, { push, signal });
    expect(push.mock.calls).toEqual([[{}], [{}]]);
    expect(handlers.report({ clientId: "a", focused: true, hostIds: ["h"] })).toEqual({});
    expect(handlers.elect({ clientId: "a", hostId: "h" })).toEqual({ alert: true });
    expect(handlers.elect({ clientId: "b", hostId: "h" })).toEqual({ alert: false });
  });

  it("swallows a rejected push", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    const handlers = createElectionHandlers(createElection());
    handlers.presence({ clientId: "a" }, { push: () => Promise.reject(new Error("gone")), signal: new AbortController().signal });
    await new Promise((resolve) => setTimeout(resolve, 10));
    process.off("unhandledRejection", unhandled);
    expect(unhandled).not.toHaveBeenCalled();
  });
});
