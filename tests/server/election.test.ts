import { describe, expect, it, vi } from "vitest";
import { ACTIVE_WINDOW_MS, createElection, createElectionHandlers, EVENT_CLAIM_TTL_MS } from "../../server/election";
import { clientId, hostId } from "../ids";

function setup(now: () => number = () => 1_000_000) {
  const election = createElection(now);
  const controllers = new Map<string, AbortController>();
  const attach = (id: string) => {
    const controller = new AbortController();
    controllers.set(id, controller);
    election.attach(clientId(id), controller.signal);
  };
  const report = (id: string, used = false, hostIds = ["h"], idleMs?: number) =>
    election.report(
      idleMs === undefined
        ? { clientId: clientId(id), used, hostIds: hostIds.map(hostId) }
        : { clientId: clientId(id), used, idleMs, hostIds: hostIds.map(hostId) },
    );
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

  it("ranks clients by OS idle time and suppresses alerts once every listening client exceeds idleTimeoutMs", () => {
    let clock = 1_000_000;
    const { election, controllers, attach, report, chosen } = setup(() => clock);
    attach("laptop");
    attach("desktop");

    // Laptop is idle for 5 minutes; desktop was active in another app 1 second ago.
    report("laptop", false, ["h"], 300_000);
    report("desktop", false, ["h"], 1_000);
    expect(chosen("laptop", "desktop")).toEqual(["desktop"]);

    // Within the 3-minute timeout, desktop wins (including 1ms before timeout).
    expect(election.elect({ clientId: clientId("desktop"), hostId: hostId("h"), idleTimeoutMs: 180_000 })).toBe(true);
    clock += 178_999;
    expect(election.elect({ clientId: clientId("desktop"), hostId: hostId("h"), idleTimeoutMs: 180_000 })).toBe(true);

    // Sub-second integer quantization jitter on idleMs does not count as new activity.
    report("laptop", false, ["h"], 478_000);
    expect(chosen("laptop", "desktop")).toEqual(["desktop"]);

    // Reaching the exact 3-minute timeout yields (mobile push takes over).
    clock += 1;
    expect(election.elect({ clientId: clientId("desktop"), hostId: hostId("h"), idleTimeoutMs: 180_000 })).toBe(false);
    // Without a timeout configured (0 / omitted), desktop still wins.
    expect(election.elect({ clientId: clientId("desktop"), hostId: hostId("h"), idleTimeoutMs: 0 })).toBe(true);

    // Activity in another app on laptop wakes it and elects it over the still-idle desktop.
    report("laptop", false, ["h"], 500);
    expect(election.elect({ clientId: clientId("laptop"), hostId: hostId("h"), idleTimeoutMs: 180_000 })).toBe(true);
    expect(election.elect({ clientId: clientId("desktop"), hostId: hostId("h"), idleTimeoutMs: 180_000 })).toBe(false);

    // A never-used client loses to any active client and times out relative to its attach time.
    attach("idleOnly");
    report("idleOnly", false, ["h"]);
    expect(chosen("idleOnly", "laptop")).toEqual(["laptop"]);
    expect(chosen("laptop", "idleOnly")).toEqual(["laptop"]);
    controllers.get("laptop")!.abort();
    controllers.get("desktop")!.abort();
    expect(election.elect({ clientId: clientId("idleOnly"), hostId: hostId("h"), idleTimeoutMs: 180_000 })).toBe(true);
    clock += 180_000;
    expect(election.elect({ clientId: clientId("idleOnly"), hostId: hostId("h"), idleTimeoutMs: 180_000 })).toBe(false);
  });

  it("prevents passive OS polls from stealing election, clears claims on disconnect, and deduplicates concurrent eventKeys", () => {
    let clock = 1_000_000;
    const { election, controllers, attach, report } = setup(() => clock);
    attach("winA");
    attach("winB");

    // Both windows on the same machine: winA was used in-app, then passive OS reports arrive milliseconds apart.
    report("winA", true, ["h"], 0);
    clock += 2_000;
    report("winA", false, ["h"], 0);
    clock += 20;
    report("winB", false, ["h"], 0);
    expect(election.elect({ clientId: clientId("winA"), hostId: hostId("h") })).toBe(true);
    expect(election.elect({ clientId: clientId("winB"), hostId: hostId("h") })).toBe(false);

    // Even once both windows go idle past ACTIVE_WINDOW_MS, the explicitly used window keeps election over the passive peer.
    clock += ACTIVE_WINDOW_MS + 5_000;
    expect(election.elect({ clientId: clientId("winA"), hostId: hostId("h") })).toBe(true);
    expect(election.elect({ clientId: clientId("winB"), hostId: hostId("h") })).toBe(false);

    // On a different machine that becomes active while winA stays idle, the active machine takes over.
    attach("otherDesktop");
    report("otherDesktop", false, ["h"], 0);
    expect(election.elect({ clientId: clientId("otherDesktop"), hostId: hostId("h") })).toBe(true);
    expect(election.elect({ clientId: clientId("winA"), hostId: hostId("h") })).toBe(false);
    controllers.get("otherDesktop")!.abort();

    // Racing pre-elect OS reports for the same eventKey elect at most one window, and disconnecting the winner releases the claim.
    report("winA", true, ["h"], 0);
    clock += 1_000;
    expect(election.elect({ clientId: clientId("winA"), hostId: hostId("h"), eventKey: "term-1" })).toBe(true);
    clock += 20;
    report("winB", false, ["h"], 0);
    expect(election.elect({ clientId: clientId("winB"), hostId: hostId("h"), eventKey: "term-1" })).toBe(false);

    // Repeated genuine alert with the same key still elects the connected winner, and immediately elects winB if winA disconnects.
    clock += 500;
    expect(election.elect({ clientId: clientId("winA"), hostId: hostId("h"), eventKey: "term-1" })).toBe(true);
    controllers.get("winA")!.abort();
    expect(election.elect({ clientId: clientId("winB"), hostId: hostId("h"), eventKey: "term-1" })).toBe(true);

    // Dropping the event's host while staying attached to the election daemon also releases claims for that host.
    attach("winA");
    report("winA", true, ["h", "h2"], 0);
    expect(election.elect({ clientId: clientId("winA"), hostId: hostId("h"), eventKey: "term-host-drop" })).toBe(true);
    report("winA", false, ["h2"], 0);
    expect(election.elect({ clientId: clientId("winB"), hostId: hostId("h"), eventKey: "term-host-drop" })).toBe(true);

    // Claims stay alive across sequential 3s planning lookups before expiring at EVENT_CLAIM_TTL_MS (5000ms).
    expect(EVENT_CLAIM_TTL_MS).toBeGreaterThanOrEqual(5000);
    report("winA", true, ["h"], 0);
    expect(election.elect({ clientId: clientId("winA"), hostId: hostId("h"), eventKey: "slow-plan" })).toBe(true);
    clock += 3_500;
    report("winB", true, ["h"], 0);
    expect(election.elect({ clientId: clientId("winB"), hostId: hostId("h"), eventKey: "slow-plan" })).toBe(false);

    // After TTL expires, a trailing use report carrying elapsed idleMs does not steal from a newer in-app use.
    clock += EVENT_CLAIM_TTL_MS;
    report("winB", true, ["h"], 0);
    clock += 2_000;
    report("winA", true, ["h"], 4_900);
    expect(election.elect({ clientId: clientId("winB"), hostId: hostId("h"), eventKey: "evt-2" })).toBe(true);
    expect(election.elect({ clientId: clientId("winA"), hostId: hostId("h"), eventKey: "evt-2" })).toBe(false);
  });

  it("falls back to an eligible non-idle window when the explicitly used window exceeded idleTimeoutMs", () => {
    let clock = 1_000_000;
    const { election, attach, report } = setup(() => clock);
    attach("laptop");
    attach("desktop");

    report("laptop", true, ["h"], 0);
    clock += 240_000;
    report("desktop", false, ["h"], 60_000);
    expect(election.elect({ clientId: clientId("desktop"), hostId: hostId("h"), idleTimeoutMs: 180_000 })).toBe(true);
    expect(election.elect({ clientId: clientId("laptop"), hostId: hostId("h"), idleTimeoutMs: 180_000 })).toBe(false);
  });

  it("re-elects on repeated identical alerts within the claim TTL so switching computers takes effect immediately", () => {
    let clock = 1_000_000;
    const { election, attach, report } = setup(() => clock);
    attach("winA");
    attach("winB");

    report("winA", true, ["h"], 0);
    report("winB", false, ["h"], 60_000);

    // Occurrence 1: winA wins, winB is deduplicated.
    expect(election.elect({ clientId: clientId("winA"), hostId: hostId("h"), eventKey: "term-same" })).toBe(true);
    expect(election.elect({ clientId: clientId("winB"), hostId: hostId("h"), eventKey: "term-same" })).toBe(false);

    // User switches to winB before the 5s TTL expires.
    clock += 2_000;
    report("winB", true, ["h"], 0);

    // Occurrence 2 (winA calls first): winA was already seen for Occurrence 1, so election reranks and hands off to winB.
    clock += 2_000;
    expect(election.elect({ clientId: clientId("winA"), hostId: hostId("h"), eventKey: "term-same" })).toBe(false);
    expect(election.elect({ clientId: clientId("winB"), hostId: hostId("h"), eventKey: "term-same" })).toBe(true);

    // User switches back to winA and Occurrence 3 arrives with winA calling first.
    clock += 2_000;
    report("winA", true, ["h"], 0);
    clock += 1_000;
    expect(election.elect({ clientId: clientId("winA"), hostId: hostId("h"), eventKey: "term-same" })).toBe(true);
    expect(election.elect({ clientId: clientId("winB"), hostId: hostId("h"), eventKey: "term-same" })).toBe(false);
  });

  it("alerts at most once per occurrence for overlapping identical events (A1, A2, B1, B2) across a focus switch", () => {
    let clock = 1_000_000;
    const { election, attach, report } = setup(() => clock);
    attach("winA");
    attach("winB");

    report("winA", true, ["h"], 0);
    report("winB", false, ["h"], 60_000);

    // Event 1: A1 wins and alerts.
    expect(election.elect({ clientId: clientId("winA"), hostId: hostId("h"), eventKey: "dup-key" })).toBe(true);

    // Focus switches from A to B before B1 arrives for Event 1.
    clock += 1_000;
    report("winB", true, ["h"], 0);

    // Event 2 arrives at A before Event 1 reaches B: A2 creates claim #2 for B without clobbering claim #1.
    clock += 500;
    expect(election.elect({ clientId: clientId("winA"), hostId: hostId("h"), eventKey: "dup-key" })).toBe(false);

    // B1 consumes claim #1 (deduplicated against A1), then B2 consumes claim #2 (alerts for Event 2).
    expect(election.elect({ clientId: clientId("winB"), hostId: hostId("h"), eventKey: "dup-key" })).toBe(false);
    expect(election.elect({ clientId: clientId("winB"), hostId: hostId("h"), eventKey: "dup-key" })).toBe(true);
  });

  it("delivers repeated alerts when a new window joins between occurrences, handles mid-election focus switches, and ignores intervening use reports", () => {
    let clock = 1_000_000;
    const { election, attach, report } = setup(() => clock);
    attach("winA");
    report("winA", true, ["h"], 0);

    // Event 1: only winA is connected to host h.
    expect(election.elect({ clientId: clientId("winA"), hostId: hostId("h"), eventKey: "join-key" })).toBe(true);

    // winB connects after Event 1 and becomes active before Event 2 arrives within 5s.
    clock += 1_000;
    attach("winB");
    report("winB", true, ["h"], 0);
    clock += 1_000;
    expect(election.elect({ clientId: clientId("winB"), hostId: hostId("h"), eventKey: "join-key" })).toBe(true);
    expect(election.elect({ clientId: clientId("winA"), hostId: hostId("h"), eventKey: "join-key" })).toBe(false);

    // Mid-election focus switch: winB calls first and loses to winA; focus switches to winB before winA calls.
    // winA must still win Event 1 instead of both windows losing.
    clock += EVENT_CLAIM_TTL_MS;
    report("winA", true, ["h"], 0);
    expect(election.elect({ clientId: clientId("winB"), hostId: hostId("h"), eventKey: "switch-key" })).toBe(false);
    clock += 200;
    report("winB", true, ["h"], 0);
    expect(election.elect({ clientId: clientId("winA"), hostId: hostId("h"), eventKey: "switch-key" })).toBe(true);

    // Intervening explicit use report on winA between winB's loss and winA's call must not leave a stale claim.
    clock += EVENT_CLAIM_TTL_MS;
    report("winA", true, ["h"], 0);
    expect(election.elect({ clientId: clientId("winB"), hostId: hostId("h"), eventKey: "use-key" })).toBe(false);
    clock += 100;
    report("winA", true, ["h"], 0);
    expect(election.elect({ clientId: clientId("winA"), hostId: hostId("h"), eventKey: "use-key" })).toBe(true);

    // Focus switches to winB; Event 2 with identical key elects winB cleanly and deduplicates winA.
    clock += 500;
    report("winB", true, ["h"], 0);
    expect(election.elect({ clientId: clientId("winB"), hostId: hostId("h"), eventKey: "use-key" })).toBe(true);
    expect(election.elect({ clientId: clientId("winA"), hostId: hostId("h"), eventKey: "use-key" })).toBe(false);
  });

  it("honors an existing claim across the idleTimeoutMs boundary in both arrival orders without duplicating or dropping alerts", () => {
    // Arrival order 1: winner calls at 179.9s idle, loser calls 200ms later after winner crossed 180s.
    let clock = 1_000_000;
    const first = setup(() => clock);
    first.attach("winA");
    first.attach("winB");
    first.report("winA", true, ["h"], 0);
    clock += 179_900;
    first.report("winB", false, ["h"], 60_000);

    expect(first.election.elect({ clientId: clientId("winA"), hostId: hostId("h"), eventKey: "idle-edge", idleTimeoutMs: 180_000 })).toBe(true);
    clock += 200;
    expect(first.election.elect({ clientId: clientId("winB"), hostId: hostId("h"), eventKey: "idle-edge", idleTimeoutMs: 180_000 })).toBe(false);

    // Next distinct occurrence elects eligible winB cleanly while winA is idle-timed-out.
    expect(first.election.elect({ clientId: clientId("winB"), hostId: hostId("h"), eventKey: "idle-edge", idleTimeoutMs: 180_000 })).toBe(true);
    expect(first.election.elect({ clientId: clientId("winA"), hostId: hostId("h"), eventKey: "idle-edge", idleTimeoutMs: 180_000 })).toBe(false);

    // Arrival order 2: loser calls at 179.9s idle (loses to winA), winner calls 200ms later after crossing 180s.
    clock = 2_000_000;
    const second = setup(() => clock);
    second.attach("winA");
    second.attach("winB");
    second.report("winA", true, ["h"], 0);
    clock += 179_900;
    second.report("winB", false, ["h"], 60_000);

    expect(second.election.elect({ clientId: clientId("winB"), hostId: hostId("h"), eventKey: "idle-edge-rev", idleTimeoutMs: 180_000 })).toBe(false);
    clock += 200;
    expect(second.election.elect({ clientId: clientId("winA"), hostId: hostId("h"), eventKey: "idle-edge-rev", idleTimeoutMs: 180_000 })).toBe(true);
  });
});
