import { describe, expect, it, vi } from "vitest";
import { createElection, createElectionHandlers } from "../../server/election";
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
  it("picks the most recently used window and ignores non-use reports", () => {
    const { attach, report, chosen } = setup();
    attach("a");
    attach("b");
    report("a", true);
    report("b", true);
    expect(chosen("a", "b")).toEqual(["b"]);
    report("a", true);
    report("b", false);
    expect(chosen("a", "b")).toEqual(["a"]);
  });

  it("fails over when the chosen client disconnects and preserves rank on re-attach", () => {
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

  it("only considers clients listening to the event's host and falls open when none reported it", () => {
    const { attach, report, chosen } = setup();
    attach("a");
    attach("b");
    expect(chosen("a", "b")).toEqual(["a", "b"]);
    report("a");
    report("b", true, ["other"]);
    expect(chosen("a", "b")).toEqual(["a"]);
  });

  it("wires presence, report, and elect RPC handlers", () => {
    const handlers = createElectionHandlers(createElection(), "k1");
    const push = vi.fn().mockResolvedValue(undefined);
    handlers.presence({ clientId: clientId("a") }, { push, signal: new AbortController().signal });
    expect(push).toHaveBeenCalledWith({ key: "k1" });
    handlers.report({ clientId: clientId("a"), used: true, hostIds: [hostId("h")] });
    expect(handlers.elect({ clientId: clientId("a"), hostId: hostId("h") })).toEqual({ alert: true });
    expect(handlers.elect({ clientId: clientId("b"), hostId: hostId("h") })).toEqual({ alert: false });
  });
});
