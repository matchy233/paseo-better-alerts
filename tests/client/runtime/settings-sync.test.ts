import { describe, expect, it, vi } from "vitest";
import { AlertSettingsSchema, toWireSettings, type AlertSettings } from "../../../shared/settings";
import {
  effectiveSettings, MISSING_REVISION, parseStoredSettings, reconcileSettings, toggleMuted, type SettingsStore,
  type StoredSettings,
} from "../../../client/runtime/settings-sync";

interface MemoryStoreOptions {
  revision?: string;
  values?: AlertSettings | null;
  omitUpdatedAt?: boolean;
  stripUpdatedAt?: boolean;
  failWrite?: boolean;
}

function contentRevision(values: AlertSettings, stripUpdatedAt?: boolean): string {
  const persisted = stripUpdatedAt
    ? (() => { const { updatedAt: _, ...rest } = values; return rest; })()
    : values;
  return `rev:${JSON.stringify(persisted)}`;
}

function memoryStore(options: MemoryStoreOptions = {}) {
  let values: AlertSettings | null =
    options.values === undefined ? AlertSettingsSchema.parse({}) : options.values;
  let revision = options.revision ?? (values ? MISSING_REVISION : "corrupt");
  const writes: AlertSettings[] = [];
  const store: SettingsStore = {
    async read(): Promise<StoredSettings> {
      if (!values) return { revision, values: null };
      const cloned = structuredClone(values);
      if (options.omitUpdatedAt) {
        const { updatedAt: _, ...legacy } = cloned;
        return { revision, values: legacy as AlertSettings };
      }
      return { revision, values: cloned };
    },
    async write(expectedRevision, next) {
      if (options.failWrite || expectedRevision !== revision) return false;
      const persisted = options.stripUpdatedAt ? AlertSettingsSchema.parse({ ...next, updatedAt: 0 }) : structuredClone(next);
      values = persisted;
      revision = contentRevision(persisted, options.stripUpdatedAt);
      writes.push(structuredClone(next));
      return true;
    },
  };
  return {
    store,
    writes,
    snapshot: () => ({ revision, values }),
  };
}

const settingsWith = (patch: Partial<AlertSettings> = {}): AlertSettings =>
  AlertSettingsSchema.parse(patch);

describe("toggleMuted", () => {
  it("toggles muted with monotonic updatedAt even when clock lags or store omits updatedAt", async () => {
    const host = memoryStore({ revision: "r1", values: settingsWith({ muted: false, updatedAt: 5000 }) });
    expect(await toggleMuted(host.store, () => 4000)).toBe(true);
    expect(host.snapshot().values).toMatchObject({ muted: true, updatedAt: 5001 });

    const legacy = memoryStore({ revision: "r1", values: settingsWith({ muted: false }), omitUpdatedAt: true });
    expect(await toggleMuted(legacy.store, () => 9000)).toBe(true);
    expect(legacy.snapshot().values).toMatchObject({ muted: true, updatedAt: 9000 });
  });

  it("parses missing RPC stores as null values so legacy peers never copy defaults, while local toggleMuted and effectiveSettings still use defaults", async () => {
    const stored = parseStoredSettings({ status: "ready", revision: MISSING_REVISION, values: settingsWith() });
    expect(stored).toEqual({ revision: MISSING_REVISION, values: null });
    expect(effectiveSettings(stored)).toEqual(settingsWith());
    expect(parseStoredSettings({ status: "ready", revision: "r1", values: settingsWith({ mode: "sound" }) }))
      .toEqual({ revision: "r1", values: settingsWith({ mode: "sound" }) });
    expect(parseStoredSettings({ status: "ready", revision: "bad", values: { mode: "nope" } }))
      .toEqual({ revision: "bad", values: null });
    expect(effectiveSettings({ revision: "bad", values: null })).toBeNull();

    const fresh = memoryStore({ revision: MISSING_REVISION, values: null });
    expect(await toggleMuted(fresh.store, () => 7000)).toBe(true);
    expect(fresh.snapshot().values).toMatchObject({ muted: true, updatedAt: 7000 });
  });

  it("returns null when the store is unreachable, invalid, or refuses writes", async () => {
    const unreachable: SettingsStore = { read: vi.fn(async () => null), write: vi.fn(async () => true) };
    const invalid = memoryStore({ revision: "bad", values: null });
    const failing = memoryStore({ revision: "r1", values: settingsWith(), failWrite: true });

    expect(await toggleMuted(unreachable)).toBeNull();
    expect(await toggleMuted(invalid.store)).toBeNull();
    expect(await toggleMuted(failing.store)).toBeNull();
  });
});

describe("reconcileSettings", () => {
  it("restores a reinstalled leader from a persisted follower without wiping the follower", async () => {
    const leader = memoryStore({ revision: MISSING_REVISION });
    const saved = settingsWith({
      events: {
        ...settingsWith().events,
        completion: { enabled: true, soundPath: "done.wav" },
        terminalFinished: { enabled: true, soundPath: "" },
      },
      updatedAt: 0,
    });
    const follower = memoryStore({ revision: "saved-1", values: saved });

    expect(await reconcileSettings([leader.store, follower.store])).toBe(true);
    expect(leader.snapshot().revision).not.toBe(MISSING_REVISION);
    expect(leader.snapshot().values).toEqual(saved);
    expect(follower.writes).toHaveLength(0);
    expect(await reconcileSettings([leader.store, follower.store])).toBe(false);
  });

  it("does not write anything when every host is uninitialized", async () => {
    const first = memoryStore({ revision: MISSING_REVISION });
    const second = memoryStore({ revision: MISSING_REVISION });

    expect(await reconcileSettings([first.store, second.store])).toBe(false);
    expect(first.snapshot().revision).toBe(MISSING_REVISION);
    expect(second.snapshot().revision).toBe(MISSING_REVISION);
  });

  it("propagates a follower's offline edit back to the leader and other followers, including an older leader without updatedAt", async () => {
    const stale = settingsWith({ mode: "visual-and-sound", updatedAt: 1000 });
    const offlineEdit = settingsWith({ mode: "sound", muted: true, updatedAt: 2500 });
    const oldLeader = memoryStore({ revision: "r-old", values: stale, omitUpdatedAt: true, stripUpdatedAt: true });
    const peerB = memoryStore({ revision: "r-b", values: stale });
    const peerC = memoryStore({ revision: "r-c", values: offlineEdit });

    expect(await reconcileSettings([oldLeader.store, peerB.store, peerC.store])).toBe(true);
    expect(oldLeader.snapshot().values).toMatchObject({ mode: "sound", muted: true });
    expect(peerB.snapshot().values).toEqual(offlineEdit);
    expect(peerC.writes).toHaveLength(0);
  });

  it("propagates updatedAt to upgraded legacy hosts with matching preferences, but stops after one probe on older daemons that strip updatedAt", async () => {
    const leader = memoryStore({ revision: "r1", values: settingsWith({ mode: "sound", updatedAt: 3000 }) });
    const upgradedFollower = memoryStore({ revision: "r-up", values: settingsWith({ mode: "sound", updatedAt: 0 }) });
    const oldFollower = memoryStore({
      revision: contentRevision(settingsWith({ mode: "sound" }), true),
      values: settingsWith({ mode: "sound", updatedAt: 0 }),
      omitUpdatedAt: true,
      stripUpdatedAt: true,
    });

    expect(await reconcileSettings([leader.store, upgradedFollower.store, oldFollower.store])).toBe(true);
    expect(upgradedFollower.snapshot().values?.updatedAt).toBe(3000);
    expect(oldFollower.writes).toHaveLength(1);

    expect(await reconcileSettings([leader.store, upgradedFollower.store, oldFollower.store])).toBe(false);
    expect(upgradedFollower.writes).toHaveLength(1);
    expect(oldFollower.writes).toHaveLength(1);
  });

  it("prefers the leader when two persisted hosts have the same updatedAt and persists saved defaults to a missing follower", async () => {
    const leaderValues = settingsWith({ mode: "sound", updatedAt: 0 });
    const leader = memoryStore({ revision: "r1", values: leaderValues });
    const follower = memoryStore({ revision: "r2", values: settingsWith({ mode: "visual", updatedAt: 0 }) });
    const fresh = memoryStore({ revision: MISSING_REVISION });

    expect(await reconcileSettings([leader.store, follower.store, fresh.store])).toBe(true);
    expect(follower.snapshot().values).toEqual(leaderValues);
    expect(fresh.snapshot().revision).not.toBe(MISSING_REVISION);
    expect(fresh.snapshot().values).toEqual(leaderValues);
  });

  it("heals an invalid peer only from a persisted peer and ignores unreachable peers or write errors", async () => {
    const invalid = memoryStore({ revision: "corrupt", values: null });
    const missing = memoryStore({ revision: MISSING_REVISION });
    expect(await reconcileSettings([missing.store, invalid.store])).toBe(false);

    const unreachable: SettingsStore = { read: async () => { throw new Error("offline"); }, write: vi.fn(async () => true) };
    const throwingTarget: SettingsStore = {
      read: async () => ({ revision: MISSING_REVISION, values: settingsWith() }),
      write: async () => { throw new Error("disk error"); },
    };
    const saved = settingsWith({ mode: "off", updatedAt: 1500 });
    const healthy = memoryStore({ revision: "r1", values: saved });

    expect(await reconcileSettings([healthy.store, throwingTarget])).toBe(false);
    expect(await reconcileSettings([unreachable, healthy.store, invalid.store])).toBe(true);
    expect(invalid.snapshot().values).toEqual(saved);
  });

  it("keeps upgraded settings intact when syncing with an older daemon that strips new fields", async () => {
    // Simulate an older 0.3.2 daemon that keeps floatingEnabled/updatedAt/5 events and strips new fields.
    let oldRaw: Record<string, unknown> = {
      mode: "visual-and-sound",
      muted: false,
      floatingEnabled: true,
      floatingCorner: "bottom-right",
      updatedAt: 500,
      events: {
        needsInput: { enabled: true, soundPath: "" },
        error: { enabled: true, soundPath: "" },
        completion: { enabled: false, soundPath: "" },
        terminalNeedsInput: { enabled: true, soundPath: "" },
        terminalFinished: { enabled: false, soundPath: "" },
      },
    };
    let oldRevision = `rev:${JSON.stringify(oldRaw)}`;
    const oldWrites: unknown[] = [];
    const oldLeader: SettingsStore = {
      async read() {
        return parseStoredSettings({ status: "ready", revision: oldRevision, values: structuredClone(oldRaw) });
      },
      async write(expectedRevision, next) {
        if (expectedRevision !== oldRevision) return false;
        const wire = toWireSettings(next);
        oldWrites.push(wire);
        oldRaw = {
          mode: wire.mode,
          muted: wire.muted,
          floatingEnabled: wire.floatingEnabled,
          floatingCorner: wire.floatingCorner,
          updatedAt: wire.updatedAt,
          events: {
            needsInput: wire.events.needsInput,
            error: wire.events.error,
            completion: wire.events.completion,
            terminalNeedsInput: wire.events.terminalNeedsInput,
            terminalFinished: wire.events.terminalFinished,
          },
        };
        oldRevision = `rev:${JSON.stringify(oldRaw)}`;
        return true;
      },
    };

    const upgradedValues = settingsWith({
      backgroundSurface: "in-app",
      floatingCorner: "bottom-right",
      idleTimeoutMinutes: 5,
      updatedAt: 1000,
      events: {
        ...settingsWith().events,
        question: { enabled: false, soundPath: "q.wav" },
        planReady: { enabled: true, soundPath: "p.wav" },
      },
    });
    const upgradedFollower = memoryStore({ revision: "r-new", values: upgradedValues });

    // Cycle 1: upgraded follower propagates to older leader (preserving floatingEnabled: false on wire).
    expect(await reconcileSettings([oldLeader, upgradedFollower.store])).toBe(true);
    expect(oldRaw.floatingEnabled).toBe(false);
    expect(oldRaw.updatedAt).toBe(1000);
    expect(upgradedFollower.writes).toHaveLength(0);

    // Cycle 2+: equal-timestamp reconciliation still prefers upgraded non-legacy snapshot and converges without clobbering.
    await reconcileSettings([oldLeader, upgradedFollower.store]);
    expect(upgradedFollower.snapshot().values).toEqual(upgradedValues);
    expect(upgradedFollower.writes).toHaveLength(0);
    expect(await reconcileSettings([oldLeader, upgradedFollower.store])).toBe(false);
  });
});
