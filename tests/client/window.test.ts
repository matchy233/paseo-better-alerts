import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AlertSettingsSchema, type AlertSettings } from "../../shared/settings";
import { createPresence } from "../../client/runtime/presence";
import { MISSING_REVISION, type SettingsStore, type StoredSettings } from "../../client/runtime/settings-sync";
import {
  alertsWindow, bootstrapBeforeAttach, followLeader, SETTINGS_FOLLOW_MS, syncWindowSettings, type WindowPeer,
} from "../../client/window";
import { clientId } from "../ids";

interface FakePeerState {
  peer: WindowPeer;
  setRank(next: string | null): void;
  snapshot(): StoredSettings;
  reads(): number;
}

function createPeer(options: {
  rank: string | null | (() => string | null);
  revision?: string;
  values?: AlertSettings | null;
  onRead?: () => Promise<void>;
  failReads?: () => boolean;
  failWrites?: () => boolean;
}): FakePeerState {
  let rank = typeof options.rank === "function" ? null : options.rank;
  const readRank = typeof options.rank === "function" ? options.rank : () => rank;
  let revision = options.revision ?? MISSING_REVISION;
  let values: AlertSettings | null =
    options.values !== undefined
      ? options.values
      : revision === MISSING_REVISION
        ? null
        : AlertSettingsSchema.parse({});
  let seq = 0;
  let readCount = 0;
  const settings: SettingsStore = {
    async read() {
      readCount += 1;
      await options.onRead?.();
      if (options.failReads?.()) return null;
      return { revision, values: values ? structuredClone(values) : null };
    },
    async write(expectedRevision, next) {
      if (options.failWrites?.() || expectedRevision !== revision) return false;
      values = structuredClone(next);
      seq += 1;
      revision = `rev-${seq}`;
      return true;
    },
  };
  const peer: WindowPeer = {
    rank: readRank,
    syncRole: vi.fn(),
    setHosts: vi.fn(),
    composers: vi.fn(() => []),
    showFloating: vi.fn(async () => null),
    settings,
    openSettings: vi.fn(),
  };
  return {
    peer,
    setRank(next) { rank = next; },
    snapshot: () => ({ revision, values }),
    reads: () => readCount,
  };
}

const flushMicrotasks = async () => {
  for (let i = 0; i < 50; i += 1) await Promise.resolve();
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("window settings reconciliation", () => {
  it("gates rank publication on bootstrap so a legacy follower timer cannot copy defaults", async () => {
    const shared = alertsWindow({});
    const saved = AlertSettingsSchema.parse({
      events: {
        ...AlertSettingsSchema.parse({}).events,
        completion: { enabled: true, soundPath: "" },
      },
      updatedAt: 1000,
    });
    let releaseFirst: (() => void) | null = null;
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
    let reads = 0;
    const oldFollower = createPeer({
      rank: "c003",
      revision: "r-c",
      values: saved,
      onRead: async () => {
        reads += 1;
        if (reads === 1) await firstGate;
      },
    });
    shared.registry.join(oldFollower.peer);

    // Simulate a legacy follower's 5s one-way copySettings timer from pre-fix builds.
    const legacyCopy = setInterval(async () => {
      const leader = shared.registry.leader();
      if (!leader || leader === oldFollower.peer) return;
      const [src, dst] = await Promise.all([leader.settings.read(), oldFollower.peer.settings.read()]);
      if (src?.values && dst) await oldFollower.peer.settings.write(dst.revision, src.values);
    }, SETTINGS_FOLLOW_MS);

    let emitAttach: ((key: string | null) => void) | null = null;
    const ac = new AbortController();
    let reinstalledLeader!: FakePeerState;
    const presence = createPresence({
      clientId: clientId("c-host-a"),
      signal: ac.signal,
      port: {
        openPresence(onAttached) {
          emitAttach = onAttached;
          return { ready: Promise.resolve(), release: vi.fn() };
        },
        reportClient: vi.fn(async () => {}),
        electAlert: vi.fn(async () => true),
        isWindowFocused: () => true,
        onWindowUse: () => () => {},
        rankChanged: () => shared.registry.changed(),
        beforeAttach: (nextKey) => bootstrapBeforeAttach(shared, reinstalledLeader.peer, nextKey),
      },
    });
    reinstalledLeader = createPeer({ rank: () => presence.rank(), revision: MISSING_REVISION });
    shared.registry.join(reinstalledLeader.peer);
    const stop = followLeader(shared, reinstalledLeader.peer);

    emitAttach!("a001");
    await flushMicrotasks();
    expect(presence.rank()).toBeNull();
    expect(shared.registry.leader()).toBe(oldFollower.peer);

    // Legacy follower's 5s timer fires mid-bootstrap and must keep its persisted settings.
    await vi.advanceTimersByTimeAsync(SETTINGS_FOLLOW_MS);
    expect(oldFollower.snapshot().values).toEqual(saved);
    expect(presence.rank()).toBeNull();

    releaseFirst!();
    await flushMicrotasks();

    expect(reinstalledLeader.snapshot().revision).not.toBe(MISSING_REVISION);
    expect(reinstalledLeader.snapshot().values).toEqual(saved);
    expect(presence.rank()).toBe("a001");
    expect(shared.registry.leader()).toBe(reinstalledLeader.peer);

    await vi.advanceTimersByTimeAsync(SETTINGS_FOLLOW_MS);
    expect(oldFollower.snapshot().values).toEqual(saved);

    clearInterval(legacyCopy);
    stop();
    ac.abort();
  });

  it("refuses attach on local read or restore failure and retries on presence reconnect", async () => {
    const shared = alertsWindow({});
    const saved = AlertSettingsSchema.parse({ mode: "sound", updatedAt: 1000 });
    const oldFollower = createPeer({ rank: "c003", revision: "r-c", values: saved });
    shared.registry.join(oldFollower.peer);

    let failRead = true;
    let failWrite = true;
    const attachers: Array<(key: string | null) => void> = [];
    const ac = new AbortController();
    let reinstalledLeader!: FakePeerState;
    const presence = createPresence({
      clientId: clientId("c-host-a"),
      signal: ac.signal,
      port: {
        openPresence(onAttached) {
          attachers.push(onAttached);
          return { ready: Promise.resolve(), release: vi.fn() };
        },
        reportClient: vi.fn(async () => {}),
        electAlert: vi.fn(async () => true),
        isWindowFocused: () => true,
        onWindowUse: () => () => {},
        rankChanged: () => shared.registry.changed(),
        beforeAttach: (nextKey) => bootstrapBeforeAttach(shared, reinstalledLeader.peer, nextKey),
      },
    });
    reinstalledLeader = createPeer({
      rank: () => presence.rank(),
      revision: MISSING_REVISION,
      failReads: () => failRead,
      failWrites: () => failWrite,
    });
    shared.registry.join(reinstalledLeader.peer);

    // Attempt 1: local store unreadable -> must not attach.
    attachers[0]!("a001");
    await flushMicrotasks();
    expect(presence.rank()).toBeNull();

    // Attempt 2: local store readable (missing), write fails -> must not attach.
    failRead = false;
    await vi.advanceTimersByTimeAsync(SETTINGS_FOLLOW_MS);
    attachers[1]!("a001");
    await flushMicrotasks();
    expect(presence.rank()).toBeNull();

    // Attempt 3: write succeeds -> restores settings and publishes rank.
    failWrite = false;
    await vi.advanceTimersByTimeAsync(SETTINGS_FOLLOW_MS);
    attachers[2]!("a001");
    await flushMicrotasks();
    expect(reinstalledLeader.snapshot().values).toEqual(saved);
    expect(presence.rank()).toBe("a001");

    ac.abort();
  });

  it("restores a missing leader from an unranked persisted legacy follower before attaching", async () => {
    const shared = alertsWindow({});
    const saved = AlertSettingsSchema.parse({ mode: "sound", updatedAt: 0 });
    const unrankedLegacy = createPeer({ rank: null, revision: "r-c", values: saved });
    const missingLeader = createPeer({ rank: null, revision: MISSING_REVISION });
    shared.registry.join(unrankedLegacy.peer);
    shared.registry.join(missingLeader.peer);

    expect(await bootstrapBeforeAttach(shared, missingLeader.peer, "a001")).toBe(true);
    expect(missingLeader.snapshot().revision).not.toBe(MISSING_REVISION);
    expect(missingLeader.snapshot().values).toEqual(saved);
  });

  it("rescues a missing already-attached leader when an unranked legacy follower joins later, and never exposes defaults if rescue fails", async () => {
    const shared = alertsWindow({});
    const saved = AlertSettingsSchema.parse({ mode: "sound", updatedAt: 0 });
    let failWrite = true;
    const missingLeader = createPeer({
      rank: "a001",
      revision: MISSING_REVISION,
      failWrites: () => failWrite,
    });
    shared.registry.join(missingLeader.peer);
    const stop = followLeader(shared, missingLeader.peer);
    await flushMicrotasks();

    // Legacy follower joins later while still unranked and starts its 5s copySettings timer.
    const lateLegacy = createPeer({ rank: null, revision: "r-c", values: saved });
    shared.registry.join(lateLegacy.peer);
    const legacyCopy = setInterval(async () => {
      const leader = shared.registry.leader();
      if (!leader || leader === lateLegacy.peer) return;
      const [src, dst] = await Promise.all([leader.settings.read(), lateLegacy.peer.settings.read()]);
      if (src?.values && dst) await lateLegacy.peer.settings.write(dst.revision, src.values);
    }, SETTINGS_FOLLOW_MS);

    // Even while rescue fails and the legacy 5s timer fires, missing leader exposes values: null so legacy follower stays intact.
    await vi.advanceTimersByTimeAsync(SETTINGS_FOLLOW_MS);
    expect(missingLeader.snapshot().revision).toBe(MISSING_REVISION);
    expect(lateLegacy.snapshot().values).toEqual(saved);

    // Once writes succeed, the next sync pass restores the missing leader.
    failWrite = false;
    await vi.advanceTimersByTimeAsync(SETTINGS_FOLLOW_MS);
    expect(missingLeader.snapshot().revision).not.toBe(MISSING_REVISION);
    expect(missingLeader.snapshot().values).toEqual(saved);
    expect(lateLegacy.snapshot().values).toEqual(saved);

    clearInterval(legacyCopy);
    stop();
  });

  it("preserves rank-based tie-breaking on equal timestamps and never swaps two unranked persisted peers", async () => {
    const shared = alertsWindow({});
    const hostASettings = AlertSettingsSchema.parse({ mode: "sound", updatedAt: 0 });
    const hostCSettings = AlertSettingsSchema.parse({ mode: "visual", updatedAt: 0 });
    const hostA = createPeer({ rank: null, revision: "r-a", values: hostASettings });
    const hostC = createPeer({ rank: null, revision: "r-c", values: hostCSettings });
    shared.registry.join(hostA.peer);
    shared.registry.join(hostC.peer);

    // Both unranked: neither overwrites the other.
    expect(await bootstrapBeforeAttach(shared, hostC.peer, "c003")).toBe(true);
    expect(hostA.snapshot().values).toEqual(hostASettings);
    expect(hostC.snapshot().values).toEqual(hostCSettings);

    // Higher-key hostC attaches first, then lower-key hostA attaches: hostA ("a001" < "c003") wins tie-break.
    hostC.setRank("c003");
    expect(await bootstrapBeforeAttach(shared, hostA.peer, "a001")).toBe(true);
    expect(hostA.snapshot().values).toEqual(hostASettings);
    expect(hostC.snapshot().values).toEqual(hostASettings);
  });

  it("drops pending rank publication if presence closes mid-bootstrap", async () => {
    const shared = alertsWindow({});
    let releaseRead: (() => void) | null = null;
    const gate = new Promise<void>((resolve) => { releaseRead = resolve; });
    const other = createPeer({
      rank: "c003",
      revision: "r-c",
      values: AlertSettingsSchema.parse({ mode: "sound", updatedAt: 1000 }),
      onRead: () => gate,
    });
    shared.registry.join(other.peer);

    let emitAttach: ((key: string | null) => void) | null = null;
    let emitClose: (() => void) | null = null;
    const ac = new AbortController();
    let joining!: FakePeerState;
    const presence = createPresence({
      clientId: clientId("c-host-a"),
      signal: ac.signal,
      port: {
        openPresence(onAttached, onClosed) {
          emitAttach = onAttached;
          emitClose = onClosed;
          return { ready: Promise.resolve(), release: vi.fn() };
        },
        reportClient: vi.fn(async () => {}),
        electAlert: vi.fn(async () => true),
        isWindowFocused: () => true,
        onWindowUse: () => () => {},
        rankChanged: () => shared.registry.changed(),
        beforeAttach: (nextKey) => bootstrapBeforeAttach(shared, joining.peer, nextKey),
      },
    });
    joining = createPeer({ rank: () => presence.rank(), revision: MISSING_REVISION });
    shared.registry.join(joining.peer);

    emitAttach!("a001");
    await flushMicrotasks();
    emitClose!();
    releaseRead!();
    await flushMicrotasks();

    expect(presence.rank()).toBeNull();
    ac.abort();
  });

  it("reconciles the whole cluster immediately when the leader attaches rank after offline edits", async () => {
    const shared = alertsWindow({});
    const stale = AlertSettingsSchema.parse({ mode: "visual-and-sound", updatedAt: 1000 });
    const offlineEdit = AlertSettingsSchema.parse({ mode: "sound", muted: true, updatedAt: 2500 });
    const leader = createPeer({ rank: null, revision: "r-a", values: stale });
    const peerB = createPeer({ rank: "b002", revision: "r-b", values: stale });
    const peerC = createPeer({ rank: "c003", revision: "r-c", values: offlineEdit });

    shared.registry.join(peerB.peer);
    shared.registry.join(peerC.peer);
    shared.registry.join(leader.peer);
    const stop = followLeader(shared, leader.peer);
    await flushMicrotasks();

    leader.setRank("a001");
    shared.registry.changed();
    await flushMicrotasks();

    expect(leader.snapshot().values).toEqual(offlineEdit);
    expect(peerB.snapshot().values).toEqual(offlineEdit);
    stop();
  });

  it("lets a follower rescue a missing older leader on the 5s timer", async () => {
    const shared = alertsWindow({});
    const saved = AlertSettingsSchema.parse({ mode: "sound", updatedAt: 2000 });
    const oldLeader = createPeer({ rank: "a001", revision: MISSING_REVISION });
    const followerPeer = createPeer({ rank: "c003", revision: "r-c", values: saved });
    shared.registry.join(oldLeader.peer);
    shared.registry.join(followerPeer.peer);

    const stop = followLeader(shared, followerPeer.peer);
    await vi.advanceTimersByTimeAsync(SETTINGS_FOLLOW_MS);

    expect(oldLeader.snapshot().revision).not.toBe(MISSING_REVISION);
    expect(oldLeader.snapshot().values).toEqual(saved);
    stop();
  });

  it("serializes overlapping sync passes, queues a peer joining mid-sync, and stops cleanly", async () => {
    const shared = alertsWindow({});
    let releaseFirstRead: (() => void) | null = null;
    const gate = new Promise<void>((resolve) => { releaseFirstRead = resolve; });
    let blockedOnce = false;
    const saved = AlertSettingsSchema.parse({ mode: "sound", updatedAt: 3000 });
    const leader = createPeer({
      rank: "a001",
      revision: "r-a",
      values: saved,
      onRead: async () => {
        if (!blockedOnce) {
          blockedOnce = true;
          await gate;
        }
      },
    });
    const firstFollower = createPeer({ rank: "b002", revision: "r-b", values: saved });
    const lateFollower = createPeer({ rank: "c003", revision: MISSING_REVISION });

    shared.registry.join(leader.peer);
    shared.registry.join(firstFollower.peer);
    const stop = followLeader(shared, leader.peer);
    await flushMicrotasks();
    expect(leader.reads()).toBe(1);

    shared.registry.join(lateFollower.peer);
    await flushMicrotasks();
    expect(leader.reads()).toBe(1);

    releaseFirstRead!();
    await flushMicrotasks();
    expect(leader.reads()).toBe(2);
    expect(lateFollower.snapshot().values).toEqual(saved);

    stop();
    const afterStop = createPeer({ rank: "d004", revision: MISSING_REVISION });
    shared.registry.join(afterStop.peer);
    await vi.advanceTimersByTimeAsync(SETTINGS_FOLLOW_MS * 2);
    expect(leader.reads()).toBe(2);
    expect(afterStop.snapshot().revision).toBe(MISSING_REVISION);
  });

  it("merges upgraded peer settings when restoring a missing store alongside a newer 0.3.2 peer", async () => {
    const shared = alertsWindow({});
    const upgradedSettings = AlertSettingsSchema.parse({
      muted: false,
      backgroundSurface: "system",
      floatingCorner: "system",
      idleTimeoutMinutes: 10,
      updatedAt: 1000,
      events: {
        ...AlertSettingsSchema.parse({}).events,
        question: { enabled: false, soundPath: "q.wav" },
        planReady: { enabled: false, soundPath: "p.wav" },
      },
    });
    const legacyRaw = {
      mode: "visual-and-sound",
      muted: true,
      floatingEnabled: false,
      floatingCorner: "bottom-right",
      updatedAt: 2000,
      events: {
        needsInput: { enabled: true, soundPath: "" },
        error: { enabled: true, soundPath: "" },
        completion: { enabled: false, soundPath: "" },
        terminalNeedsInput: { enabled: true, soundPath: "" },
        terminalFinished: { enabled: false, soundPath: "" },
      },
    };
    const legacyPeer = createPeer({
      rank: "b002",
      revision: "r-old",
      values: legacyRaw as unknown as AlertSettings,
    });
    const upgradedPeer = createPeer({ rank: "c003", revision: "r-up", values: upgradedSettings });
    const missingLeader = createPeer({ rank: null, revision: MISSING_REVISION });
    shared.registry.join(legacyPeer.peer);
    shared.registry.join(upgradedPeer.peer);
    shared.registry.join(missingLeader.peer);

    expect(await bootstrapBeforeAttach(shared, missingLeader.peer, "a001")).toBe(true);
    expect(missingLeader.snapshot().values).toMatchObject({
      muted: true,
      updatedAt: 2000,
      backgroundSurface: "system",
      floatingCorner: "system",
      idleTimeoutMinutes: 10,
      events: expect.objectContaining({
        question: { enabled: false, soundPath: "q.wav" },
        planReady: { enabled: false, soundPath: "p.wav" },
      }),
    });

    // Subsequent leader reconciliation preserves upgraded fields on both upgraded peers.
    missingLeader.setRank("a001");
    expect(await syncWindowSettings(shared, missingLeader.peer)).toBe(true);
    expect(upgradedPeer.snapshot().values).toMatchObject({
      muted: true,
      updatedAt: 2000,
      backgroundSurface: "system",
      idleTimeoutMinutes: 10,
      events: expect.objectContaining({
        question: { enabled: false, soundPath: "q.wav" },
        planReady: { enabled: false, soundPath: "p.wav" },
      }),
    });
  });

  it("consults unranked upgraded peers as merge base during bootstrap so a stale attaching peer never wipes newer split settings", async () => {
    const shared = alertsWindow({});
    const legacyRaw = {
      mode: "visual-and-sound",
      muted: true,
      floatingEnabled: false,
      floatingCorner: "bottom-right",
      updatedAt: 2000,
      events: {
        needsInput: { enabled: true, soundPath: "" },
        error: { enabled: true, soundPath: "" },
        completion: { enabled: false, soundPath: "" },
        terminalNeedsInput: { enabled: true, soundPath: "" },
        terminalFinished: { enabled: false, soundPath: "" },
      },
    };
    const rankedLegacy = createPeer({
      rank: "b002",
      revision: "r-old",
      values: legacyRaw as unknown as AlertSettings,
    });
    const unrankedNewer = createPeer({
      rank: null,
      revision: "r-new",
      values: AlertSettingsSchema.parse({
        muted: false,
        backgroundSurface: "system",
        floatingCorner: "system",
        idleTimeoutMinutes: 10,
        updatedAt: 1000,
        events: {
          ...AlertSettingsSchema.parse({}).events,
          question: { enabled: false, soundPath: "q.wav" },
          planReady: { enabled: false, soundPath: "p.wav" },
        },
      }),
    });
    const staleAttaching = createPeer({
      rank: null,
      revision: "r-stale",
      values: AlertSettingsSchema.parse({
        muted: false,
        backgroundSurface: "in-app",
        idleTimeoutMinutes: 0,
        updatedAt: 500,
      }),
    });
    shared.registry.join(rankedLegacy.peer);
    shared.registry.join(unrankedNewer.peer);
    shared.registry.join(staleAttaching.peer);

    // staleAttaching bootstraps while unrankedNewer is still unranked; unrankedNewer must not be written to,
    // and staleAttaching must merge rankedLegacy's edit onto unrankedNewer rather than its own stale defaults.
    expect(await bootstrapBeforeAttach(shared, staleAttaching.peer, "a001")).toBe(true);
    expect(unrankedNewer.snapshot().revision).toBe("r-new");
    expect(staleAttaching.snapshot().values).toMatchObject({
      muted: true,
      updatedAt: 2000,
      backgroundSurface: "system",
      floatingCorner: "system",
      idleTimeoutMinutes: 10,
      events: expect.objectContaining({
        question: { enabled: false, soundPath: "q.wav" },
        planReady: { enabled: false, soundPath: "p.wav" },
      }),
    });

    // When unrankedNewer later attaches, it receives the merged mute edit while keeping its split/surface/idle settings.
    staleAttaching.setRank("a001");
    expect(await bootstrapBeforeAttach(shared, unrankedNewer.peer, "c003")).toBe(true);
    expect(unrankedNewer.snapshot().values).toMatchObject({
      muted: true,
      updatedAt: 2000,
      backgroundSurface: "system",
      floatingCorner: "system",
      idleTimeoutMinutes: 10,
      events: expect.objectContaining({
        question: { enabled: false, soundPath: "q.wav" },
        planReady: { enabled: false, soundPath: "p.wav" },
      }),
    });
  });

  it("does nothing when solo ranked", async () => {
    const shared = alertsWindow({});
    const solo = createPeer({ rank: "a001", revision: "r1", values: AlertSettingsSchema.parse({ updatedAt: 1 }) });
    shared.registry.join(solo.peer);

    expect(await syncWindowSettings(shared, solo.peer)).toBe(false);
    expect(solo.reads()).toBe(0);
  });
});
