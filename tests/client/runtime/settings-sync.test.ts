import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { AlertSettingsSchema, stampSettings, type AlertSettings } from "../../../shared/settings";
import {
  createLegacyCompatStore, createPre040CompatStore, createRpcSettingsStore, effectiveSettings, MISSING_REVISION,
  parseStoredSettings, reconcileSettings, toggleMuted, type SettingsStore, type StoredSettings,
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
  AlertSettingsSchema.parse({ ...AlertSettingsSchema.parse({}), ...patch });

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

  it("reconciles cleanly with an unmodified 0.3.2 peer bundle and daemon without losing split settings or failing on system corner", async () => {
    // Exact 0.3.2 server schema: concrete floatingCorner enum, floatingEnabled boolean, 5-key rule soundPaths.
    const LegacyAlertKindSchema = z.enum([
      "needsInput",
      "error",
      "completion",
      "terminalNeedsInput",
      "terminalFinished",
    ]);
    const LegacyEventSchema = (enabled: boolean) =>
      z.object({ enabled: z.boolean().default(enabled), soundPath: z.string().default("") }).prefault({});
    const LegacyRuleSchema = z.object({
      name: z.string().default(""),
      mode: z.enum(["custom", "silent", "off"]).default("custom"),
      soundPaths: z.partialRecord(LegacyAlertKindSchema, z.string()).default({}),
    });
    const LegacySettingsSchema = z.object({
      mode: z.enum(["off", "sound", "visual", "visual-and-sound"]).default("visual-and-sound"),
      muted: z.boolean().default(false),
      floatingEnabled: z.boolean().default(true),
      floatingCorner: z.enum(["bottom-right", "top-right"]).default("bottom-right"),
      fontFamily: z.string().default(""),
      autoDismissSeconds: z.literal([3, 4, 6, 8, 10, 15, 30]).default(6),
      maxStackedCards: z.literal([1, 2, 3, 4, 5, 6]).default(4),
      suppressWhenAgentFocused: z.boolean().default(true),
      includeSubagents: z.boolean().default(true),
      providerRules: z.record(z.string(), LegacyRuleSchema).default({}),
      projectRules: z.record(z.string(), LegacyRuleSchema).default({}),
      updatedAt: z.number().int().nonnegative().default(0),
      events: z
        .object({
          needsInput: LegacyEventSchema(true),
          error: LegacyEventSchema(true),
          completion: LegacyEventSchema(false),
          terminalNeedsInput: LegacyEventSchema(true),
          terminalFinished: LegacyEventSchema(false),
        })
        .prefault({}),
    });

    // Unmodified 0.3.2 peer: read() never sets `legacy: true` and write() never calls `toWireSettings`.
    let oldRaw = LegacySettingsSchema.parse({ floatingEnabled: true, floatingCorner: "top-right", updatedAt: 500 });
    let oldRevision = `rev:${JSON.stringify(oldRaw)}`;
    let oldWriteCalls = 0;
    const oldLeader: SettingsStore = {
      async read() {
        return { revision: oldRevision, values: structuredClone(oldRaw) as unknown as AlertSettings };
      },
      async write(expectedRevision, next) {
        oldWriteCalls++;
        if (expectedRevision !== oldRevision) return false;
        const parsed = LegacySettingsSchema.safeParse(next);
        if (!parsed.success) return false;
        oldRaw = parsed.data;
        oldRevision = `rev:${JSON.stringify(oldRaw)}`;
        return true;
      },
    };

    // Real current SettingsStore backed by a current-schema daemon.
    let newRaw = settingsWith({
      muted: true,
      backgroundSurface: "system",
      floatingCorner: "system",
      idleTimeoutMinutes: 5,
      updatedAt: 1000,
      providerRules: {
        claude: { name: "Claude", mode: "custom", soundPaths: { needsInput: "n.wav", question: "q.wav" } },
      },
      events: {
        ...settingsWith().events,
        question: { enabled: false, soundPath: "q.wav" },
        planReady: { enabled: true, soundPath: "p.wav" },
      },
    });
    let newRevision = `rev:${JSON.stringify(newRaw)}`;
    const upgradedStore = createRpcSettingsStore({
      async read() {
        return { status: "ready", revision: newRevision, values: structuredClone(newRaw) };
      },
      async write(input) {
        if (input.revision !== newRevision) return { status: "conflict" };
        newRaw = AlertSettingsSchema.parse(input.values);
        newRevision = `rev:${JSON.stringify(newRaw)}`;
        return { status: "saved" };
      },
    });

    // Cycle 1: upgraded follower propagates muted/floatingEnabled/rules cleanly to 0.3.2 leader even with floatingCorner: "system".
    expect(await reconcileSettings([oldLeader, upgradedStore])).toBe(true);
    expect(oldRaw.muted).toBe(true);
    expect(oldRaw.floatingEnabled).toBe(false);
    expect(oldRaw.floatingCorner).toBe("top-right");
    expect(oldRaw.updatedAt).toBe(1000);
    expect(oldRaw.providerRules.claude.soundPaths).toEqual({ needsInput: "n.wav" });
    expect(oldWriteCalls).toBe(1);

    // Cycle 2: equal-timestamp reconciliation converges with zero extra writes and keeps upgraded settings intact.
    expect(await reconcileSettings([oldLeader, upgradedStore])).toBe(false);
    expect(oldWriteCalls).toBe(1);
    expect(newRaw.floatingCorner).toBe("system");
    expect(newRaw.backgroundSurface).toBe("system");
    expect(newRaw.idleTimeoutMinutes).toBe(5);
    expect(newRaw.events.question).toEqual({ enabled: false, soundPath: "q.wav" });

    // If the 0.3.2 bundle itself runs reconcileSettings on equal timestamps and tries to overwrite upgradedStore, write() blocks it.
    expect(await upgradedStore.write(newRevision, structuredClone(oldRaw) as unknown as AlertSettings)).toBe(false);
    expect(newRaw.idleTimeoutMinutes).toBe(5);
    expect(newRaw.events.question).toEqual({ enabled: false, soundPath: "q.wav" });

    // Toggling mute against the 0.3.2 leader succeeds and merges onto the upgraded peer without losing new-only fields.
    expect(await toggleMuted(oldLeader, () => 2000)).toBe(false);
    expect(oldRaw.muted).toBe(false);
    expect(oldRaw.updatedAt).toBe(2000);
    expect(await reconcileSettings([oldLeader, upgradedStore])).toBe(true);
    expect(newRaw.muted).toBe(false);
    expect(newRaw.updatedAt).toBe(2000);
    expect(newRaw.backgroundSurface).toBe("system");
    expect(newRaw.idleTimeoutMinutes).toBe(5);
    expect(newRaw.events.question).toEqual({ enabled: false, soundPath: "q.wav" });
    expect(newRaw.providerRules.claude.soundPaths).toEqual({ needsInput: "n.wav", question: "q.wav" });

    // An unmodified 0.3.2 follower reading the upgraded peer's v3 compat store gets 0.3.2-valid, platform-independent values.
    const compatView = createLegacyCompatStore(upgradedStore);
    const exposedToOldFollower = await compatView.read();
    expect(exposedToOldFollower?.values).toBeTruthy();
    const parsedByOldFollower = LegacySettingsSchema.safeParse(exposedToOldFollower?.values);
    expect(parsedByOldFollower.success).toBe(true);
    if (parsedByOldFollower.success) {
      expect(parsedByOldFollower.data.floatingCorner).toBe("bottom-right");
      expect(parsedByOldFollower.data.floatingEnabled).toBe(false);
      expect(parsedByOldFollower.data.providerRules.claude.soundPaths).toEqual({ needsInput: "n.wav" });
    }
  });

  it("preserves a newer upgraded follower's split settings across three-host reconciliation when a legacy edit wins", async () => {
    const staleLeader = memoryStore({
      revision: "r-leader",
      values: settingsWith({
        muted: false,
        backgroundSurface: "in-app",
        idleTimeoutMinutes: 0,
        updatedAt: 500,
        events: {
          ...settingsWith().events,
          question: { enabled: true, soundPath: "" },
          planReady: { enabled: true, soundPath: "" },
        },
      }),
    });
    const newerFollower = memoryStore({
      revision: "r-follower",
      values: settingsWith({
        muted: false,
        backgroundSurface: "system",
        idleTimeoutMinutes: 10,
        updatedAt: 1000,
        events: {
          ...settingsWith().events,
          question: { enabled: false, soundPath: "q.wav" },
          planReady: { enabled: false, soundPath: "p.wav" },
        },
      }),
    });
    let legacyRaw = {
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
    const legacyPeer: SettingsStore = {
      async read() {
        return { revision: "r-old", values: structuredClone(legacyRaw) as unknown as AlertSettings };
      },
      async write() {
        return true;
      },
    };

    // Pass 1: legacy edit (2000) wins, merged against newerFollower (1000) rather than staleLeader (500).
    expect(await reconcileSettings([staleLeader.store, newerFollower.store, legacyPeer])).toBe(true);
    for (const host of [staleLeader, newerFollower]) {
      expect(host.snapshot().values).toMatchObject({
        muted: true,
        updatedAt: 2000,
        backgroundSurface: "system",
        idleTimeoutMinutes: 10,
        events: expect.objectContaining({
          question: { enabled: false, soundPath: "q.wav" },
          planReady: { enabled: false, soundPath: "p.wav" },
        }),
      });
    }

    // Pass 2: equal timestamps across both upgraded hosts converge cleanly without staleLeader overwriting newerFollower.
    expect(await reconcileSettings([staleLeader.store, newerFollower.store, legacyPeer])).toBe(false);
    expect(newerFollower.snapshot().values?.idleTimeoutMinutes).toBe(10);
    expect(newerFollower.snapshot().values?.events.question).toEqual({ enabled: false, soundPath: "q.wav" });

    // Even if a 0.3.2 leader calls write() directly on a stale upgraded RPC store, resolvePeerSnapshots preserves newerFollower's fields.
    let staleRaw = settingsWith({ muted: false, idleTimeoutMinutes: 0, updatedAt: 500 });
    let staleRev = "r-stale";
    const staleRpcStore = createRpcSettingsStore(
      {
        async read() {
          return { status: "ready", revision: staleRev, values: structuredClone(staleRaw) };
        },
        async write(input) {
          if (input.revision !== staleRev) return { status: "conflict" };
          staleRaw = AlertSettingsSchema.parse(input.values);
          staleRev = `rev:${JSON.stringify(staleRaw)}`;
          return { status: "saved" };
        },
      },
      { resolvePeerSnapshots: async () => [newerFollower.snapshot()] },
    );
    expect(await staleRpcStore.write(staleRev, structuredClone(legacyRaw) as unknown as AlertSettings)).toBe(true);
    expect(staleRaw).toMatchObject({
      muted: true,
      updatedAt: 2000,
      backgroundSurface: "system",
      idleTimeoutMinutes: 10,
      events: expect.objectContaining({ question: { enabled: false, soundPath: "q.wav" } }),
    });

    // Direct legacy writes to a missing upgraded RPC store also merge against resolvePeerSnapshots instead of wiping upgraded fields.
    let missingRaw: AlertSettings | null = null;
    let missingRev: string = MISSING_REVISION;
    const missingRpcStore = createRpcSettingsStore(
      {
        async read() {
          return { status: "ready", revision: missingRev, values: missingRaw ? structuredClone(missingRaw) : {} };
        },
        async write(input) {
          if (input.revision !== missingRev) return { status: "conflict" };
          missingRaw = AlertSettingsSchema.parse(input.values);
          missingRev = `rev:${JSON.stringify(missingRaw)}`;
          return { status: "saved" };
        },
      },
      { resolvePeerSnapshots: async () => [newerFollower.snapshot()] },
    );
    expect(await missingRpcStore.write(MISSING_REVISION, structuredClone(legacyRaw) as unknown as AlertSettings)).toBe(true);
    expect(missingRaw).toMatchObject({
      muted: true,
      updatedAt: 2000,
      backgroundSurface: "system",
      idleTimeoutMinutes: 10,
      events: expect.objectContaining({ question: { enabled: false, soundPath: "q.wav" } }),
    });
  });

  it("preserves legacy identity across in-place 0.3.2 daemon upgrades so offline mute edits merge instead of wiping upgraded hosts", async () => {
    // Raw 0.3.2 alerts.json on disk, read back through Paseo's AlertSettingsSchema.parseAsync after an in-place upgrade.
    let onDiskLegacyFile: Record<string, unknown> = {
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
    let inPlaceRev = `rev:${JSON.stringify(onDiskLegacyFile)}`;
    const inPlaceUpgraded = createRpcSettingsStore({
      async read() {
        return { status: "ready", revision: inPlaceRev, values: AlertSettingsSchema.parse(onDiskLegacyFile) };
      },
      async write(input) {
        if (input.revision !== inPlaceRev) return { status: "conflict" };
        onDiskLegacyFile = AlertSettingsSchema.parse(input.values);
        inPlaceRev = `rev:${JSON.stringify(onDiskLegacyFile)}`;
        return { status: "saved" };
      },
    });

    // Offline mute toggle via either Command Center or General Settings preserves all migrated fields;
    // explicitly changing corner clears only "corner" so the chosen corner wins while other fields still merge.
    const fromGeneralMute = stampSettings(AlertSettingsSchema.parse(onDiskLegacyFile), { muted: false }, 2200);
    expect(fromGeneralMute.legacyFields).toEqual([
      "surface", "corner", "idle", "question", "planReady", "ruleQuestion", "rulePlanReady",
    ]);
    expect(fromGeneralMute.legacySoundSource).toBe(true);
    const withExplicitCorner = stampSettings(fromGeneralMute, { floatingCorner: "top-right" }, 2300);
    expect(withExplicitCorner.legacyFields).toEqual([
      "surface", "idle", "question", "planReady", "ruleQuestion", "rulePlanReady",
    ]);
    expect(withExplicitCorner.legacySoundSource).toBe(true);
    expect(await toggleMuted(inPlaceUpgraded, () => 2500)).toBe(false);
    expect((await inPlaceUpgraded.read())?.legacy).toBe(true);
    // Explicitly save top-right on the in-place upgraded host while offline.
    const beforeCorner = await inPlaceUpgraded.read();
    expect(
      await inPlaceUpgraded.write(
        beforeCorner!.revision,
        stampSettings(beforeCorner!.values!, { floatingCorner: "top-right" }, 2600),
      ),
    ).toBe(true);

    const existingUpgraded = memoryStore({
      revision: "r-existing",
      values: settingsWith({
        muted: true,
        backgroundSurface: "system",
        floatingCorner: "system",
        idleTimeoutMinutes: 10,
        soundSource: "notification-sounds",
        updatedAt: 1000,
        events: {
          ...settingsWith().events,
          question: { enabled: false, soundPath: "q.wav" },
          planReady: { enabled: false, soundPath: "p.wav" },
        },
      }),
    });

    // Reconciling keeps the explicit top-right corner and muted state while preserving existingUpgraded's surface, idle, and split events.
    expect(await reconcileSettings([inPlaceUpgraded, existingUpgraded.store])).toBe(true);
    for (const values of [AlertSettingsSchema.parse(onDiskLegacyFile), existingUpgraded.snapshot().values]) {
      expect(values).toMatchObject({
        muted: false,
        updatedAt: 2600,
        backgroundSurface: "system",
        floatingCorner: "top-right",
        idleTimeoutMinutes: 10,
        soundSource: "notification-sounds",
        events: expect.objectContaining({
          question: { enabled: false, soundPath: "q.wav" },
          planReady: { enabled: false, soundPath: "p.wav" },
        }),
      });
      expect(values?.legacyFields).toBeUndefined();
    }

    // Converges with zero further writes once legacyFields has been cleared.
    expect(await reconcileSettings([inPlaceUpgraded, existingUpgraded.store])).toBe(false);
  });

  it("merges explicit preferences across partially migrated hosts and keeps single-rule edits scoped away from global events and unrelated rules", async () => {
    const legacyDisk = (overrides: Record<string, unknown> = {}) => ({
      mode: "visual-and-sound",
      muted: false,
      floatingEnabled: false,
      floatingCorner: "bottom-right",
      updatedAt: 500,
      providerRules: {
        claude: { name: "Claude", mode: "custom", soundPaths: { needsInput: "n.wav" } },
        codex: { name: "Codex", mode: "custom", soundPaths: { needsInput: "c.wav" } },
      },
      events: {
        needsInput: { enabled: true, soundPath: "" },
        error: { enabled: true, soundPath: "" },
        completion: { enabled: false, soundPath: "" },
        terminalNeedsInput: { enabled: true, soundPath: "" },
        terminalFinished: { enabled: false, soundPath: "" },
      },
      ...overrides,
    });
    const makeInPlaceStore = (initial: Record<string, unknown>) => {
      let raw: Record<string, unknown> = initial;
      let rev = `rev:${JSON.stringify(raw)}`;
      return {
        store: createRpcSettingsStore({
          async read() {
            return { status: "ready", revision: rev, values: AlertSettingsSchema.parse(raw) };
          },
          async write(input) {
            if (input.revision !== rev) return { status: "conflict" };
            raw = AlertSettingsSchema.parse(input.values);
            rev = `rev:${JSON.stringify(raw)}`;
            return { status: "saved" };
          },
        }),
        current: () => AlertSettingsSchema.parse(raw),
      };
    };

    // Two hosts upgrade in place: hostA sets idleTimeoutMinutes=10 (still partially migrated), hostB makes a newer offline mute edit.
    const hostA = makeInPlaceStore(legacyDisk());
    const hostB = makeInPlaceStore(legacyDisk());
    const readA = await hostA.store.read();
    expect(
      await hostA.store.write(readA!.revision, stampSettings(readA!.values!, { idleTimeoutMinutes: 10 }, 1500)),
    ).toBe(true);
    expect(await toggleMuted(hostB.store, () => 2000)).toBe(true);

    expect(await reconcileSettings([hostA.store, hostB.store])).toBe(true);
    for (const values of [hostA.current(), hostB.current()]) {
      expect(values.muted).toBe(true);
      expect(values.idleTimeoutMinutes).toBe(10);
      expect(values.updatedAt).toBe(2000);
      expect(values.legacyFields).toEqual([
        "surface", "corner", "question", "planReady", "ruleQuestion", "rulePlanReady",
      ]);
      expect(values.legacySoundSource).toBe(true);
    }
    expect(await reconcileSettings([hostA.store, hostB.store])).toBe(false);

    // Host B edits only codex's question sound; global "question" marker stays intact and unrelated rules are preserved on reconnect.
    const readB2 = await hostB.store.read();
    expect(
      await hostB.store.write(
        readB2!.revision,
        stampSettings(
          readB2!.values!,
          {
            providerRules: {
              ...readB2!.values!.providerRules,
              codex: {
                ...readB2!.values!.providerRules.codex!,
                soundPaths: { needsInput: "c.wav", question: "codex-q.wav" },
              },
            },
          },
          2500,
        ),
      ),
    ).toBe(true);
    expect(hostB.current().legacyFields).toContain("question");
    expect(hostB.current().legacyFields).toContain("ruleQuestion");

    // Reconnecting with an already-upgraded hostC preserves hostC's disabled global events.question and claude's question sound
    // while keeping hostA's idleTimeoutMinutes=10 and hostB's codex question sound.
    const hostC = memoryStore({
      revision: "r-c",
      values: settingsWith({
        muted: false,
        backgroundSurface: "system",
        floatingCorner: "system",
        idleTimeoutMinutes: 5,
        updatedAt: 1000,
        providerRules: {
          claude: { name: "Claude", mode: "custom", soundPaths: { needsInput: "n.wav", question: "claude-q.wav" } },
          codex: { name: "Codex", mode: "custom", soundPaths: { needsInput: "c.wav", question: "old-codex-q.wav" } },
        },
        events: {
          ...settingsWith().events,
          question: { enabled: false, soundPath: "global-q.wav" },
          planReady: { enabled: false, soundPath: "global-p.wav" },
        },
      }),
    });

    expect(await reconcileSettings([hostA.store, hostB.store, hostC.store])).toBe(true);
    for (const values of [hostA.current(), hostB.current(), hostC.snapshot().values]) {
      expect(values).toMatchObject({
        muted: true,
        updatedAt: 2500,
        backgroundSurface: "system",
        floatingCorner: "system",
        idleTimeoutMinutes: 10,
        events: expect.objectContaining({
          question: { enabled: false, soundPath: "global-q.wav" },
          planReady: { enabled: false, soundPath: "global-p.wav" },
        }),
        providerRules: {
          claude: { name: "Claude", mode: "custom", soundPaths: { needsInput: "n.wav", question: "claude-q.wav" } },
          codex: { name: "Codex", mode: "custom", soundPaths: { needsInput: "c.wav", question: "codex-q.wav" } },
        },
      });
      expect(values?.legacyFields).toBeUndefined();
    }
    expect(await reconcileSettings([hostA.store, hostB.store, hostC.store])).toBe(false);
  });

  it("preserves explicit surface and corner choices across in-place upgraded mute edits and keeps cleared rule sounds cleared", async () => {
    const legacyDisk = () => ({
      mode: "visual-and-sound",
      muted: false,
      floatingEnabled: true,
      floatingCorner: "bottom-right",
      updatedAt: 500,
      providerRules: {
        claude: { name: "Claude", mode: "custom", soundPaths: { needsInput: "n.wav" } },
        codex: { name: "Codex", mode: "custom", soundPaths: { needsInput: "c.wav" } },
      },
      events: {
        needsInput: { enabled: true, soundPath: "" },
        error: { enabled: true, soundPath: "" },
        completion: { enabled: false, soundPath: "" },
        terminalNeedsInput: { enabled: true, soundPath: "" },
        terminalFinished: { enabled: false, soundPath: "" },
      },
    });
    const makeInPlaceStore = (initial: Record<string, unknown>) => {
      let raw: Record<string, unknown> = initial;
      let rev = `rev:${JSON.stringify(raw)}`;
      return {
        store: createRpcSettingsStore({
          async read() {
            return { status: "ready", revision: rev, values: AlertSettingsSchema.parse(raw) };
          },
          async write(input) {
            if (input.revision !== rev) return { status: "conflict" };
            raw = AlertSettingsSchema.parse(input.values);
            rev = `rev:${JSON.stringify(raw)}`;
            return { status: "saved" };
          },
        }),
        current: () => AlertSettingsSchema.parse(raw),
      };
    };

    const hostA = makeInPlaceStore(legacyDisk());
    const hostB = makeInPlaceStore(legacyDisk());

    // Host A selects System notifications and Top right; Host B retains migrated floating + bottom-right and makes a newer mute edit.
    const a1 = await hostA.store.read();
    expect(
      await hostA.store.write(
        a1!.revision,
        stampSettings(a1!.values!, { backgroundSurface: "system", floatingCorner: "top-right" }, 1500),
      ),
    ).toBe(true);
    expect(await toggleMuted(hostB.store, () => 2000)).toBe(true);

    expect(await reconcileSettings([hostA.store, hostB.store])).toBe(true);
    for (const values of [hostA.current(), hostB.current()]) {
      expect(values).toMatchObject({
        muted: true,
        backgroundSurface: "system",
        floatingCorner: "top-right",
        updatedAt: 2000,
      });
      expect(values.legacyFields).toEqual(["idle", "question", "planReady", "ruleQuestion", "rulePlanReady"]);
      expect(values.legacySoundSource).toBe(true);
    }

    // Both partially migrated hosts synchronize a codex question sound override, then host A clears it back to event sound.
    const a2 = await hostA.store.read();
    expect(
      await hostA.store.write(
        a2!.revision,
        stampSettings(
          a2!.values!,
          {
            providerRules: {
              ...a2!.values!.providerRules,
              codex: { ...a2!.values!.providerRules.codex!, soundPaths: { needsInput: "c.wav", question: "codex-q.wav" } },
            },
          },
          2500,
        ),
      ),
    ).toBe(true);
    expect(await reconcileSettings([hostA.store, hostB.store])).toBe(true);
    expect(hostB.current().providerRules.codex?.soundPaths.question).toBe("codex-q.wav");

    const a3 = await hostA.store.read();
    expect(
      await hostA.store.write(
        a3!.revision,
        stampSettings(
          a3!.values!,
          {
            providerRules: {
              ...a3!.values!.providerRules,
              codex: { ...a3!.values!.providerRules.codex!, soundPaths: { needsInput: "c.wav" } },
            },
          },
          3000,
        ),
      ),
    ).toBe(true);
    expect(await reconcileSettings([hostA.store, hostB.store])).toBe(true);
    for (const values of [hostA.current(), hostB.current()]) {
      expect(values.providerRules.codex?.soundPaths.question).toBeUndefined();
      expect(values.legacyEditedRuleSounds).toEqual(["providerRules:codex:question"]);
    }
    expect(await reconcileSettings([hostA.store, hostB.store])).toBe(false);

    // Reconnecting with a fully current host keeps codex cleared while still inheriting unrelated claude question sound.
    const hostC = memoryStore({
      revision: "r-c",
      values: settingsWith({
        updatedAt: 1000,
        providerRules: {
          claude: { name: "Claude", mode: "custom", soundPaths: { needsInput: "n.wav", question: "claude-q.wav" } },
          codex: { name: "Codex", mode: "custom", soundPaths: { needsInput: "c.wav", question: "old-codex-q.wav" } },
        },
      }),
    });
    expect(await reconcileSettings([hostA.store, hostB.store, hostC.store])).toBe(true);
    for (const values of [hostA.current(), hostB.current(), hostC.snapshot().values]) {
      expect(values?.providerRules.codex?.soundPaths.question).toBeUndefined();
      expect(values?.providerRules.claude?.soundPaths.question).toBe("claude-q.wav");
      expect(values?.legacyFields).toBeUndefined();
      expect(values?.legacyEditedRuleSounds).toBeUndefined();
    }
    expect(await reconcileSettings([hostA.store, hostB.store, hostC.store])).toBe(false);
  });

  it("preserves explicit soundSource across both full and partially migrated pre-0.4.0 snapshots and unmodified pre-0.4.0 peers", async () => {
    const pre040Events = {
      needsInput: { enabled: true, soundPath: "" },
      question: { enabled: true, soundPath: "" },
      planReady: { enabled: true, soundPath: "" },
      error: { enabled: true, soundPath: "" },
      completion: { enabled: false, soundPath: "" },
      terminalNeedsInput: { enabled: true, soundPath: "" },
      terminalFinished: { enabled: false, soundPath: "" },
    };

    const makeInPlaceStore = (initial: Record<string, unknown>) => {
      let raw: Record<string, unknown> = initial;
      let rev = `rev:${JSON.stringify(raw)}`;
      return {
        store: createRpcSettingsStore({
          async read() {
            return { status: "ready", revision: rev, values: AlertSettingsSchema.parse(raw) };
          },
          async write(input) {
            if (input.revision !== rev) return { status: "conflict" };
            raw = AlertSettingsSchema.parse(input.values);
            rev = `rev:${JSON.stringify(raw)}`;
            return { status: "saved" };
          },
        }),
        current: () => AlertSettingsSchema.parse(raw),
      };
    };

    // Case 1: full pre-0.4.0 snapshot upgrades in place, toggles mute offline, then reconciles with a 0.4.0 peer.
    const fullPre040 = makeInPlaceStore({
      mode: "visual-and-sound",
      muted: false,
      backgroundSurface: "system",
      floatingCorner: "top-right",
      idleTimeoutMinutes: 5,
      updatedAt: 500,
      events: pre040Events,
    });
    expect(await toggleMuted(fullPre040.store, () => 2000)).toBe(true);
    expect(fullPre040.current().legacyFields).toBeUndefined();
    expect(fullPre040.current().legacySoundSource).toBe(true);

    const peer040 = memoryStore({
      revision: "r-040",
      values: settingsWith({
        muted: false,
        backgroundSurface: "floating",
        floatingCorner: "system",
        idleTimeoutMinutes: 10,
        soundSource: "notification-sounds",
        updatedAt: 1000,
      }),
    });

    expect(await reconcileSettings([fullPre040.store, peer040.store])).toBe(true);
    for (const values of [fullPre040.current(), peer040.snapshot().values]) {
      expect(values).toMatchObject({
        muted: true,
        backgroundSurface: "system",
        floatingCorner: "top-right",
        idleTimeoutMinutes: 5,
        soundSource: "notification-sounds",
        updatedAt: 2000,
      });
      expect(values?.legacyFields).toBeUndefined();
      expect(values?.legacySoundSource).toBeUndefined();
    }
    expect(await reconcileSettings([fullPre040.store, peer040.store])).toBe(false);

    // Case 2: partially migrated pre-0.4.0 snapshot (existing legacyFields without soundSource) upgrades and toggles mute.
    const partialPre040 = makeInPlaceStore({
      mode: "visual-and-sound",
      muted: true,
      backgroundSurface: "floating",
      floatingCorner: "bottom-right",
      idleTimeoutMinutes: 0,
      legacyFields: ["idle", "question", "planReady"],
      updatedAt: 1500,
      events: pre040Events,
    });
    expect(await toggleMuted(partialPre040.store, () => 2500)).toBe(false);
    expect(partialPre040.current().legacyFields).toEqual(["idle", "question", "planReady"]);
    expect(partialPre040.current().legacySoundSource).toBe(true);

    expect(await reconcileSettings([partialPre040.store, peer040.store])).toBe(true);
    for (const values of [partialPre040.current(), peer040.snapshot().values]) {
      expect(values).toMatchObject({
        muted: false,
        idleTimeoutMinutes: 5,
        soundSource: "notification-sounds",
        updatedAt: 2500,
      });
      expect(values?.legacyFields).toBeUndefined();
      expect(values?.legacySoundSource).toBeUndefined();
    }

    // Case 3: a persisted pre-0.4.0 (c8af247) daemon with strict 7-value MigratedFieldSchema accepts writes from an upgraded host
    // that still carries legacySoundSource (and optional 7-value legacyFields), propagates mute for failover, and converges cleanly.
    const Pre040EventSchema = z.object({ enabled: z.boolean(), soundPath: z.string() });
    const Pre040Schema = z.object({
      mode: z.enum(["off", "sound", "visual", "visual-and-sound"]).default("visual-and-sound"),
      muted: z.boolean().default(false),
      backgroundSurface: z.enum(["floating", "system", "in-app"]).default("floating"),
      floatingCorner: z.enum(["system", "bottom-right", "top-right"]).default("system"),
      fontFamily: z.string().default(""),
      autoDismissSeconds: z.literal([3, 4, 6, 8, 10, 15, 30]).default(6),
      maxStackedCards: z.literal([1, 2, 3, 4, 5, 6]).default(4),
      suppressWhenAgentFocused: z.boolean().default(true),
      includeSubagents: z.boolean().default(true),
      idleTimeoutMinutes: z.literal([0, 3, 5, 10, 15, 30]).default(0),
      providerRules: z.record(z.string(), z.any()).default({}),
      projectRules: z.record(z.string(), z.any()).default({}),
      updatedAt: z.number().int().nonnegative().default(0),
      legacyFields: z
        .array(z.enum(["surface", "corner", "idle", "question", "planReady", "ruleQuestion", "rulePlanReady"]))
        .optional(),
      legacyEditedRuleSounds: z.array(z.string()).optional(),
      events: z.object({
        needsInput: Pre040EventSchema,
        question: Pre040EventSchema,
        planReady: Pre040EventSchema,
        error: Pre040EventSchema,
        completion: Pre040EventSchema,
        terminalNeedsInput: Pre040EventSchema,
        terminalFinished: Pre040EventSchema,
      }),
    });
    let pre040DaemonRaw = Pre040Schema.parse({ muted: false, updatedAt: 500, events: pre040Events });
    let pre040DaemonRev = `rev:${JSON.stringify(pre040DaemonRaw)}`;
    let pre040WriteCalls = 0;
    const pre040DaemonStore = createRpcSettingsStore({
      async read() {
        return { status: "ready", revision: pre040DaemonRev, values: structuredClone(pre040DaemonRaw) };
      },
      async write(input) {
        pre040WriteCalls += 1;
        if (input.revision !== pre040DaemonRev) return { status: "conflict" };
        const parsed = Pre040Schema.safeParse(input.values);
        if (!parsed.success) return { status: "invalid" };
        pre040DaemonRaw = parsed.data;
        pre040DaemonRev = `rev:${JSON.stringify(pre040DaemonRaw)}`;
        return { status: "saved" };
      },
    });
    const upgradedMutedHost = makeInPlaceStore({
      mode: "visual-and-sound",
      muted: false,
      backgroundSurface: "floating",
      floatingCorner: "system",
      idleTimeoutMinutes: 0,
      updatedAt: 500,
      events: pre040Events,
    });
    expect(await toggleMuted(upgradedMutedHost.store, () => 2600)).toBe(true);
    expect(upgradedMutedHost.current().legacySoundSource).toBe(true);

    // Reconciliation writes muted: true to the persisted pre-0.4.0 daemon without schema rejection and converges with zero extra writes.
    expect(await reconcileSettings([upgradedMutedHost.store, pre040DaemonStore])).toBe(true);
    expect(pre040DaemonRaw.muted).toBe(true);
    expect(pre040DaemonRaw.updatedAt).toBe(2600);
    expect(pre040WriteCalls).toBe(1);
    expect(await reconcileSettings([upgradedMutedHost.store, pre040DaemonStore])).toBe(false);
    expect(pre040WriteCalls).toBe(1);

    // Explicit soundSource on an upgraded host also converges cleanly against a pre-0.4.0 daemon and compat view.
    const peer040Read = await peer040.store.read();
    await peer040.store.write(
      peer040Read!.revision,
      stampSettings(peer040Read!.values!, { muted: false, soundSource: "notification-sounds" }, 2800),
    );
    expect(await reconcileSettings([peer040.store, pre040DaemonStore])).toBe(true);
    expect(pre040DaemonRaw.muted).toBe(false);
    expect(pre040DaemonRaw.updatedAt).toBe(2800);
    expect(await reconcileSettings([peer040.store, pre040DaemonStore])).toBe(false);
    const pre040View = await createPre040CompatStore(peer040.store).read();
    expect(Pre040Schema.safeParse(pre040View?.values).success).toBe(true);
    expect((pre040View?.values as Record<string, unknown>)?.soundSource).toBeUndefined();

    // Case 4: an unmodified pre-0.4.0 peer bundle calling write() directly on a 0.4.0 store cannot erase soundSource.
    let raw040 = settingsWith({ muted: false, soundSource: "notification-sounds", updatedAt: 3000 });
    let rev040 = `rev:${JSON.stringify(raw040)}`;
    const rpc040 = createRpcSettingsStore({
      async read() {
        return { status: "ready", revision: rev040, values: structuredClone(raw040) };
      },
      async write(input) {
        if (input.revision !== rev040) return { status: "conflict" };
        raw040 = AlertSettingsSchema.parse(input.values);
        rev040 = `rev:${JSON.stringify(raw040)}`;
        return { status: "saved" };
      },
    });
    const unmodifiedPre040Payload = {
      mode: "visual-and-sound",
      muted: true,
      backgroundSurface: "floating",
      floatingCorner: "system",
      fontFamily: "",
      autoDismissSeconds: 6,
      maxStackedCards: 4,
      suppressWhenAgentFocused: true,
      includeSubagents: true,
      idleTimeoutMinutes: 0,
      providerRules: {},
      projectRules: {},
      updatedAt: 3000,
      events: pre040Events,
    };
    // Equal-timestamp write from pre-0.4.0 peer is rejected.
    expect(await rpc040.write(rev040, unmodifiedPre040Payload as unknown as AlertSettings)).toBe(false);
    expect(raw040.soundSource).toBe("notification-sounds");
    // Newer mute edit from pre-0.4.0 peer merges and retains soundSource.
    expect(
      await rpc040.write(rev040, { ...unmodifiedPre040Payload, updatedAt: 3500 } as unknown as AlertSettings),
    ).toBe(true);
    expect(raw040).toMatchObject({ muted: true, soundSource: "notification-sounds", updatedAt: 3500 });
  });
});
