import type { PaseoApi } from "@getpaseo/client";
import { afterEach, expect, it, vi } from "vitest";
import { ATTENTION_EVENT, TERMINAL_ATTENTION_EVENT } from "../../../client/runtime/attention";
import { createHostObserver, type AttentionApi, type AttentionObserver } from "../../../client/runtime/observer";
import { agentId, hostId } from "../../ids";

const check = (api: PaseoApi): AttentionApi => api;
void check;

const first = { hostId: hostId("first"), label: "First", status: "online" };
const second = { hostId: hostId("second"), label: "Second", status: "online" };
const event = { agentId: "same", reason: "finished", timestamp: "first turn" };

function fakeApi(title = "Agent") {
  const feeds: { observer?: AttentionObserver; release: ReturnType<typeof vi.fn<() => Promise<void>>>; unsubscribe: ReturnType<typeof vi.fn<() => void>> }[] = [];
  const refresh = vi.fn<() => Promise<unknown>>().mockResolvedValue(undefined);
  const api = {
    observeEvents: vi.fn<AttentionApi["observeEvents"]>(() => {
      const feed: (typeof feeds)[number] = { release: vi.fn().mockResolvedValue(undefined), unsubscribe: vi.fn() };
      feeds.push(feed);
      return {
        subscribe(observer) {
          feed.observer = observer;
          observer.snapshot({ type: ATTENTION_EVENT, payload: event });
          return feed.unsubscribe;
        },
        release: feed.release,
      };
    }),
    agents: { ref: () => ({ refresh, current: () => ({ title }) }) },
    workspaces: { ref: () => ({ refresh: async () => ({ projectId: "p1" }) }) },
  } satisfies AttentionApi;
  return { api, feeds, refresh };
}

function fixture() {
  const apis = new Map<string, AttentionApi>();
  const onAttention = vi.fn();
  const resolveApi = vi.fn((id: string) => {
    const api = apis.get(id);
    if (!api) throw new Error("Disconnected");
    return api;
  });
  const observer = createHostObserver({ resolveApi, onAttention });
  return { apis, observer, onAttention, resolveApi };
}

const agent = (value: typeof event) => ({ source: "agent", event: value });

function update(observer: AttentionObserver | undefined, payload = event, type: string = ATTENTION_EVENT) {
  observer?.update({ type, payload });
}

afterEach(() => { vi.useRealTimers(); });

it("ignores snapshots, filters updates, and preserves each event and source host", () => {
  const { apis, observer, onAttention } = fixture();
  const a = fakeApi();
  const b = fakeApi();
  apis.set(first.hostId, a.api);
  observer.setHosts([first, second]);
  expect(a.api.observeEvents).toHaveBeenCalledWith([ATTENTION_EVENT, TERMINAL_ATTENTION_EVENT], { notifications: false });
  expect(onAttention).not.toHaveBeenCalled();
  apis.set(second.hostId, b.api);
  observer.sync();
  update(a.feeds[0].observer, event, "agent_update");
  update(a.feeds[0].observer, { ...event, reason: "bad" });
  update(a.feeds[0].observer);
  update(a.feeds[0].observer, { ...event, timestamp: "second turn" });
  update(b.feeds[0].observer);
  expect(onAttention.mock.calls).toEqual([
    [first, agent(event)], [first, agent({ ...event, timestamp: "second turn" })], [second, agent(event)],
  ]);
  observer.dispose();
  expect(a.feeds[0].release).toHaveBeenCalledOnce();
  expect(b.feeds[0].release).toHaveBeenCalledOnce();
});

it("replaces changed and errored connections, and ignores released updates", () => {
  const { apis, observer, onAttention, resolveApi } = fixture();
  const a = fakeApi();
  const b = fakeApi();
  apis.set(first.hostId, a.api);
  apis.set(second.hostId, fakeApi().api);
  observer.setHosts([first]);
  apis.set(first.hostId, b.api);
  observer.sync();
  expect(a.feeds[0].unsubscribe).toHaveBeenCalledOnce();
  expect(a.feeds[0].release).toHaveBeenCalledOnce();
  update(a.feeds[0].observer);
  expect(onAttention).not.toHaveBeenCalled();
  b.feeds[0].observer?.error?.(new Error("closed"));
  expect(b.feeds[0].release).toHaveBeenCalledOnce();
  observer.sync();
  expect(b.feeds).toHaveLength(2);
  apis.delete(first.hostId);
  observer.sync();
  expect(b.feeds[1].release).toHaveBeenCalledOnce();
  apis.set(first.hostId, b.api);
  observer.sync();
  expect(b.feeds).toHaveLength(3);
  expect(resolveApi).not.toHaveBeenCalledWith(second.hostId);
  observer.setHosts([]);
  expect(b.feeds[2].release).toHaveBeenCalledOnce();
});

it("returns an agent's title, or null on a missing host, rejection or timeout", async () => {
  vi.useFakeTimers();
  const { observer, apis } = fixture();
  const a = fakeApi("Build agent");
  apis.set(first.hostId, a.api);
  observer.setHosts([first]);
  expect((await observer.agentInfo(first.hostId, agentId("agent")))?.title).toBe("Build agent");
  expect(await observer.agentInfo(second.hostId, agentId("agent"))).toBeNull();
  a.refresh.mockRejectedValueOnce(new Error("stale"));
  expect(await observer.agentInfo(first.hostId, agentId("agent"))).toBeNull();
  a.refresh.mockImplementationOnce(() => new Promise(() => {}));
  const title = observer.agentInfo(first.hostId, agentId("agent"));
  await vi.advanceTimersByTimeAsync(1500);
  expect(await title).toBeNull();
  observer.dispose();
});

const terminal = { terminalId: "t1", cwd: "/repo", workspaceId: "w1", reason: "needs_input", title: "Terminal needs input", body: "build" };

it("turns terminal events into terminal signals and ignores invalid ones", () => {
  const { apis, observer, onAttention } = fixture();
  const a = fakeApi();
  apis.set(first.hostId, a.api);
  observer.setHosts([first]);
  const feed = a.feeds[0].observer;
  update(feed, terminal as never, TERMINAL_ATTENTION_EVENT);
  update(feed, terminal as never, TERMINAL_ATTENTION_EVENT);
  update(feed, { ...terminal, reason: "bogus" } as never, TERMINAL_ATTENTION_EVENT);
  expect(onAttention.mock.calls).toEqual([
    [first, { source: "terminal", event: terminal }],
    [first, { source: "terminal", event: terminal }],
  ]);
  observer.dispose();
  update(feed, terminal as never, TERMINAL_ATTENTION_EVENT);
  expect(onAttention).toHaveBeenCalledTimes(2);
});
