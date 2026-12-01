import { describe, expect, it, vi } from "vitest";
import { createElection, createElectionHandlers, DETACHED_LIMIT } from "../../server/election";
import { clientId, hostId } from "../ids";

function setup() {
  const election = createElection();
  const controllers = new Map<string, AbortController>();
  const attach = (id: string) => {
    const controller = new AbortController();
    controllers.set(id, controller);
    election.attach(clientId(id), controller.signal);
  };
  const report = (id: string, used = false, hostIds = ["h"]) =>
    election.report({ clientId: clientId(id), used, hostIds: hostIds.map(hostId) });
  const chosen = (...ids: string[]) =>
    ids.filter((id) => election.elect({ clientId: clientId(id), hostId: hostId("h") }));
  return { election, controllers, attach, report, chosen };
}

describe("election", () => {
  it("chooses a lone client", () => {
    const { attach, report, chosen } = setup();
    attach("a");
    report("a");
    expect(chosen("a")).toEqual(["a"]);
  });

  it("chooses the longest connected when none was used", () => {
    const { attach, report, chosen } = setup();
    attach("a");
    attach("b");
    report("b");
    report("a");
    expect(chosen("b", "a")).toEqual(["a"]);
  });

  it("follows use and ignores reports without use", () => {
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
    expect(election.elect({ clientId: clientId("z"), hostId: hostId("h") })).toBe(false);
  });

  it("keeps the rank of a client that re-attaches before its old attach aborts", () => {
    const { attach, report, chosen, controllers } = setup();
    attach("a");
    attach("b");
    report("a", true);
    report("b", true);
    const old = controllers.get("b")!;
    attach("b");
    old.abort();
    report("b");
    expect(chosen("a", "b")).toEqual(["b"]);
  });

  it("keeps the rank of a client that re-attaches after its old attach aborted", () => {
    const { attach, report, chosen, controllers } = setup();
    attach("a");
    attach("b");
    report("a", true);
    report("b", true);
    controllers.get("b")!.abort();
    expect(chosen("a", "b")).toEqual(["a"]);
    attach("b");
    report("b");
    expect(chosen("a", "b")).toEqual(["b"]);
  });

  it("remembers the newest detached clients up to the limit and forgets older ones", () => {
    const { attach, report, chosen, controllers } = setup();
    attach("kept");
    report("kept", true);
    for (let index = 0; index <= DETACHED_LIMIT; index++) {
      attach(`gone${index}`);
      report(`gone${index}`, true);
      controllers.get(`gone${index}`)!.abort();
    }
    attach("gone0");
    report("gone0");
    expect(chosen("kept", "gone0")).toEqual(["kept"]);
    attach("gone1");
    report("gone1");
    expect(chosen("kept", "gone0", "gone1")).toEqual(["gone1"]);
  });

  it("registers nothing for an aborted signal", () => {
    const { election } = setup();
    const controller = new AbortController();
    controller.abort();
    election.attach(clientId("a"), controller.signal);
    election.report({ clientId: clientId("a"), used: true, hostIds: [hostId("h")] });
    expect(election.elect({ clientId: clientId("a"), hostId: hostId("h") })).toBe(true);
    expect(election.elect({ clientId: clientId("b"), hostId: hostId("h") })).toBe(true);
  });
});

describe("election handlers", () => {
  it("registers the client and pushes one event per registration", () => {
    const election = createElection();
    const handlers = createElectionHandlers(election, "k1");
    const push = vi.fn().mockResolvedValue(undefined);
    const signal = new AbortController().signal;
    expect(handlers.presence({ clientId: clientId("a") }, { push, signal })).toBeUndefined();
    handlers.presence({ clientId: clientId("a") }, { push, signal });
    expect(push.mock.calls).toEqual([[{ key: "k1" }], [{ key: "k1" }]]);
    expect(handlers.report({ clientId: clientId("a"), used: true, hostIds: [hostId("h")] })).toEqual({});
    expect(handlers.elect({ clientId: clientId("a"), hostId: hostId("h") })).toEqual({ alert: true });
    expect(handlers.elect({ clientId: clientId("b"), hostId: hostId("h") })).toEqual({ alert: false });
  });

  it("swallows a rejected push", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    const handlers = createElectionHandlers(createElection(), "k1");
    handlers.presence({ clientId: clientId("a") }, { push: () => Promise.reject(new Error("gone")), signal: new AbortController().signal });
    await new Promise((resolve) => setTimeout(resolve, 10));
    process.off("unhandledRejection", unhandled);
    expect(unhandled).not.toHaveBeenCalled();
  });
});
