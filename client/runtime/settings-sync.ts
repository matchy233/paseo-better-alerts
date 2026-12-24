import {
  AlertSettingsSchema, isLegacySettings, isMissingSoundSourceWire, isWireLegacySettings, mergeLegacySettings,
  MIGRATED_FIELDS, stampSettings, toLegacySnapshotValues, toLegacyWireSettings, toPre040SnapshotValues,
  toWireSettings, type AlertSettings, type ResolvedCorner,
} from "../../shared/settings";

// Paseo's PluginSettingsStore returns revision "missing" when alerts.json does not exist on disk.
export const MISSING_REVISION = "missing";

export interface StoredSettings {
  revision: string;
  /** Null when the stored values fail the schema. */
  values: AlertSettings | null;
  /** True when stored values came from 0.3.2 (either a 0.3.2 daemon or an in-place migrated 0.3.2 file). */
  legacy?: boolean;
  /** True when the peer daemon itself speaks only the 0.3.2 schema (rejects "system" corner / 7-key rules). */
  wireLegacy?: boolean;
  /** True when the peer daemon speaks the pre-0.4.0 schema (7-key events/rules without soundSource). */
  wirePre040?: boolean;
}

export interface SettingsStore {
  /** Null when the daemon cannot be reached. */
  read(): Promise<StoredSettings | null>;
  write(revision: string, values: AlertSettings): Promise<boolean>;
}

export interface PersistedSettings {
  revision: string;
  values: AlertSettings;
  legacy?: boolean;
  wireLegacy?: boolean;
  wirePre040?: boolean;
}

// Tracks revisions where a write did not converge stored content (older daemons strip updatedAt or new fields).
const triedSyncState = new WeakMap<SettingsStore, { revision: string; sourceKey: string }>();

export function isPersisted(stored: StoredSettings): stored is PersistedSettings {
  return stored.revision !== MISSING_REVISION && stored.values !== null;
}

// Older WindowPeer builds omit updatedAt; normalize missing values to 0.
export function updatedAtOf(settings: unknown): number {
  if (!settings || typeof settings !== "object") return 0;
  const value = (settings as { updatedAt?: unknown }).updatedAt;
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

export function isLegacySnapshot(stored: StoredSettings): boolean {
  return Boolean(stored.legacy) || (stored.values !== null && isLegacySettings(stored.values));
}

function isWireLegacySnapshot(stored: StoredSettings): boolean {
  return Boolean(stored.wireLegacy) || (stored.values !== null && isWireLegacySettings(stored.values));
}

function isPre040WireSnapshot(stored: StoredSettings): boolean {
  return Boolean(stored.wirePre040) ||
    (stored.values !== null && !isWireLegacySettings(stored.values) && isMissingSoundSourceWire(stored.values));
}

function normalizeSnapshotValues(stored: StoredSettings): AlertSettings | null {
  if (stored.values === null) return null;
  if (!isLegacySettings(stored.values)) return stored.values;
  const parsed = AlertSettingsSchema.safeParse(stored.values);
  return parsed.success ? parsed.data : null;
}

function concreteCornerOf(settings: unknown): ResolvedCorner {
  if (settings && typeof settings === "object") {
    const corner = (settings as { floatingCorner?: unknown }).floatingCorner;
    if (corner === "bottom-right" || corner === "top-right") return corner;
  }
  return "bottom-right";
}

function canonical(value: unknown): unknown {
  if (!value || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(canonical);
  const entries = new Map(Object.entries(value));
  return Object.fromEntries([...entries.keys()].sort().map((key) => [key, canonical(entries.get(key))]));
}

function samePreferences(left: AlertSettings, right: AlertSettings): boolean {
  const { updatedAt: _left, ...leftPrefs } = left;
  const { updatedAt: _right, ...rightPrefs } = right;
  return JSON.stringify(canonical(leftPrefs)) === JSON.stringify(canonical(rightPrefs));
}

function legacyProjection(settings: AlertSettings, fallbackCorner: ResolvedCorner): unknown {
  const { updatedAt: _updatedAt, ...prefs } = toLegacySnapshotValues(settings, fallbackCorner);
  return canonical(prefs);
}

function sameLegacyPreferences(
  authoritative: AlertSettings,
  target: AlertSettings,
  fallbackCorner: ResolvedCorner,
): boolean {
  return JSON.stringify(legacyProjection(authoritative, fallbackCorner)) ===
    JSON.stringify(legacyProjection(target, fallbackCorner));
}

function pre040Projection(settings: AlertSettings): unknown {
  const { updatedAt: _updatedAt, ...prefs } = toPre040SnapshotValues(settings);
  return canonical(prefs);
}

function samePre040Preferences(authoritative: AlertSettings, target: AlertSettings): boolean {
  return JSON.stringify(pre040Projection(authoritative)) === JSON.stringify(pre040Projection(target));
}

interface RankedSnapshot {
  stored: StoredSettings;
  raw: unknown;
  values: AlertSettings;
  legacy: boolean;
  weight: number;
}

function legacyWeight(stored: StoredSettings, values: AlertSettings): number {
  if (isWireLegacySnapshot(stored)) return MIGRATED_FIELDS.length + 3;
  const count = (values.legacyFields?.length ?? 0) + (values.legacySoundSource ? 1 : 0);
  return isPre040WireSnapshot(stored) ? count + 0.5 : count;
}

function outranksSnapshot(candidate: RankedSnapshot, best: RankedSnapshot): boolean {
  const candidateAt = updatedAtOf(candidate.values);
  const bestAt = updatedAtOf(best.values);
  if (candidateAt !== bestAt) return candidateAt > bestAt;
  return candidate.weight < best.weight;
}

function pickAuthoritativeEntry(snapshots: readonly StoredSettings[]): RankedSnapshot | null {
  let best: RankedSnapshot | null = null;
  for (const stored of snapshots) {
    if (!isPersisted(stored)) continue;
    const values = normalizeSnapshotValues(stored);
    if (!values) continue;
    const candidate: RankedSnapshot = {
      stored,
      raw: stored.values,
      values,
      legacy: isLegacySnapshot(stored),
      weight: legacyWeight(stored, values),
    };
    if (!best || outranksSnapshot(candidate, best)) best = candidate;
  }
  return best;
}

function collectMergeBases(
  snapshots: readonly StoredSettings[],
  exclude?: StoredSettings,
): AlertSettings[] {
  const candidates: RankedSnapshot[] = [];
  for (const stored of snapshots) {
    if (stored === exclude || !isPersisted(stored) || isWireLegacySnapshot(stored)) continue;
    const values = normalizeSnapshotValues(stored);
    if (!values) continue;
    candidates.push({
      stored,
      raw: stored.values,
      values,
      legacy: isLegacySnapshot(stored),
      weight: legacyWeight(stored, values),
    });
  }
  candidates.sort((left, right) => {
    const timeDiff = updatedAtOf(right.values) - updatedAtOf(left.values);
    if (timeDiff !== 0) return timeDiff;
    return left.weight - right.weight;
  });
  return candidates.map((entry) => entry.values);
}

function resolveCurrentAuthoritative(
  snapshots: readonly StoredSettings[],
  authoritative: RankedSnapshot,
  extraSnapshots: readonly StoredSettings[] = [],
): AlertSettings {
  if (!authoritative.legacy) return authoritative.values;
  const bases = collectMergeBases([...snapshots, ...extraSnapshots], authoritative.stored);
  return bases.length > 0
    ? (mergeLegacySettings(bases, authoritative.raw) ?? authoritative.values)
    : authoritative.values;
}

export function pickAuthoritative(
  snapshots: readonly StoredSettings[],
  extraSnapshots: readonly StoredSettings[] = [],
): AlertSettings | null {
  const authoritative = pickAuthoritativeEntry(snapshots);
  return authoritative ? resolveCurrentAuthoritative(snapshots, authoritative, extraSnapshots) : null;
}

function needsSync(
  store: SettingsStore,
  authoritative: AlertSettings,
  target: StoredSettings,
  sourceKey: string,
): boolean {
  if (!isPersisted(target)) return true;
  const targetValues = normalizeSnapshotValues(target);
  if (!targetValues) return true;
  if (isWireLegacySnapshot(target)) {
    const corner = concreteCornerOf(target.values);
    if (
      sameLegacyPreferences(authoritative, targetValues, corner) &&
      updatedAtOf(targetValues) === updatedAtOf(authoritative)
    ) {
      return false;
    }
  } else if (isPre040WireSnapshot(target)) {
    if (
      samePre040Preferences(authoritative, targetValues) &&
      updatedAtOf(targetValues) === updatedAtOf(authoritative)
    ) {
      return false;
    }
  } else if (
    samePreferences(authoritative, targetValues) &&
    updatedAtOf(targetValues) === updatedAtOf(authoritative)
  ) {
    return false;
  }
  const tried = triedSyncState.get(store);
  return !tried || tried.revision !== target.revision || tried.sourceKey !== sourceKey;
}

async function writeCompatible(
  store: SettingsStore,
  target: StoredSettings,
  values: AlertSettings,
): Promise<boolean> {
  if (isWireLegacySnapshot(target)) {
    return store.write(target.revision, toLegacyWireSettings(values, concreteCornerOf(target.values))).catch(() => false);
  }
  const saved = await store.write(target.revision, values).catch(() => false);
  if (saved || isPersisted(target)) return saved;
  return store.write(target.revision, toLegacyWireSettings(values)).catch(() => false);
}

const readSafely = (store: SettingsStore) => store.read().catch(() => null);

/** Parses a Paseo settings read response, keeping missing stores null so legacy peers never copy defaults. */
export function parseStoredSettings(result: { status: string; revision: string; values?: unknown }): StoredSettings {
  if (result.revision === MISSING_REVISION) return { revision: MISSING_REVISION, values: null };
  const raw = result.status === "ready" ? result.values : undefined;
  const parsed = AlertSettingsSchema.safeParse(raw);
  if (!parsed.success) return { revision: result.revision, values: null };
  const wireLegacy = isWireLegacySettings(raw);
  const wirePre040 = !wireLegacy && isMissingSoundSourceWire(raw);
  const legacy =
    wireLegacy ||
    wirePre040 ||
    isLegacySettings(raw) ||
    Boolean(parsed.data.legacyFields?.length) ||
    Boolean(parsed.data.legacySoundSource);
  return {
    revision: result.revision,
    values: parsed.data,
    ...(legacy ? { legacy: true } : {}),
    ...(wireLegacy ? { wireLegacy: true } : {}),
    ...(wirePre040 ? { wirePre040: true } : {}),
  };
}

export interface SettingsRpcClient {
  read(): Promise<{ status: string; revision: string; values?: unknown }>;
  write(input: { revision: string; values: AlertSettings & { floatingEnabled: boolean } }): Promise<{ status: string }>;
}

export interface SettingsSyncOptions {
  resolvePeerSnapshots?: () => Promise<readonly StoredSettings[]>;
}

/** Wraps host settings RPCs and guards against older 0.3.2 peer bundles overwriting newer fields on equal timestamps. */
export function createRpcSettingsStore(
  rpcClient: SettingsRpcClient,
  options?: SettingsSyncOptions,
): SettingsStore {
  let lastRead: StoredSettings | null = null;

  async function read(): Promise<StoredSettings | null> {
    try {
      const stored = parseStoredSettings(await rpcClient.read());
      lastRead = stored;
      return stored;
    } catch {
      return null;
    }
  }

  return {
    read,
    async write(revision, values) {
      try {
        let next = values;
        // Older peer bundles (0.3.2 or pre-0.4.0 without soundSource) on WINDOW_KEY call write() directly.
        if (isWireLegacySettings(values) || isMissingSoundSourceWire(values)) {
          const current = lastRead?.revision === revision ? lastRead : await read();
          const hasUpgradedCurrent = Boolean(current && isPersisted(current) && !isWireLegacySnapshot(current));
          if (hasUpgradedCurrent && updatedAtOf(current!.values) >= updatedAtOf(values)) return false;
          const peers = await options?.resolvePeerSnapshots?.().catch(() => []) ?? [];
          const clusterSnapshots = [...(current && isPersisted(current) ? [current] : []), ...peers];
          const newestCluster = !hasUpgradedCurrent ? pickAuthoritative(clusterSnapshots) : null;
          if (newestCluster && updatedAtOf(newestCluster) > updatedAtOf(values)) {
            next = newestCluster;
          } else {
            const bases = collectMergeBases(clusterSnapshots);
            const resolved = bases.length > 0
              ? mergeLegacySettings(bases, values)
              : AlertSettingsSchema.safeParse(values).data ?? null;
            if (!resolved) return false;
            next = resolved;
          }
        }
        const saved = (await rpcClient.write({ revision, values: toWireSettings(next) })).status === "saved";
        if (saved) lastRead = null;
        return saved;
      } catch {
        return false;
      }
    },
  };
}

/** Exposes a pre-0.4.0-schema-compatible read view so older peers on WINDOW_KEY v3 converge cleanly. */
export function createPre040CompatStore(store: SettingsStore): SettingsStore {
  return {
    async read() {
      const stored = await store.read();
      if (!stored || stored.values === null) return stored;
      const values = normalizeSnapshotValues(stored);
      if (!values) return { revision: stored.revision, values: null };
      return {
        revision: stored.revision,
        values: toPre040SnapshotValues(values) as unknown as AlertSettings,
      };
    },
    write: (revision, values) => store.write(revision, values),
  };
}

/** Exposes a 0.3.2-schema-compatible read view over a current SettingsStore for older peers on WINDOW_KEY v3. */
export function createLegacyCompatStore(
  store: SettingsStore,
  fallbackCorner: () => ResolvedCorner = () => "bottom-right",
): SettingsStore {
  return {
    async read() {
      const stored = await store.read();
      if (!stored || stored.values === null) return stored;
      const values = normalizeSnapshotValues(stored);
      if (!values) return { revision: stored.revision, values: null };
      return {
        revision: stored.revision,
        values: toLegacySnapshotValues(values, fallbackCorner()) as unknown as AlertSettings,
      };
    },
    write: (revision, values) => store.write(revision, values),
  };
}

/** Resolves stored values, falling back to schema defaults only for an uninitialized missing store. */
export function effectiveSettings(stored: StoredSettings | null): AlertSettings | null {
  if (!stored) return null;
  const normalized = normalizeSnapshotValues(stored);
  if (normalized) return normalized;
  return stored.revision === MISSING_REVISION ? AlertSettingsSchema.parse({}) : null;
}

/** Returns the new muted state, or null when the store could not be changed. */
export async function toggleMuted(store: SettingsStore, now: () => number = Date.now): Promise<boolean | null> {
  const stored = await readSafely(store);
  const base = effectiveSettings(stored);
  if (!stored || !base) return null;
  const muted = !base.muted;
  const next = stampSettings({ ...base, updatedAt: updatedAtOf(base) }, { muted }, now());
  const saved = await writeCompatible(store, stored, next);
  return saved ? muted : null;
}

/** Reconciles ranked stores to the newest persisted copy; returns whether any store was written. */
export async function reconcileSettings(
  stores: readonly SettingsStore[],
  options?: SettingsSyncOptions,
): Promise<boolean> {
  const entries = (await Promise.all(stores.map(async (store) => ({ store, stored: await readSafely(store) }))))
    .filter((entry): entry is { store: SettingsStore; stored: StoredSettings } => entry.stored !== null);
  const snapshots = entries.map((entry) => entry.stored);
  const authoritative = pickAuthoritativeEntry(snapshots);
  if (!authoritative) return false;
  // When a legacy or partially migrated edit wins, consult all peers so each migrated field resolves from its newest explicit owner.
  const extraSnapshots = authoritative.legacy
    ? await options?.resolvePeerSnapshots?.().catch(() => []) ?? []
    : [];
  const currentTargetValues = resolveCurrentAuthoritative(snapshots, authoritative, extraSnapshots);
  const writes = entries
    .map((entry) => {
      const targetValues = isWireLegacySnapshot(entry.stored) ? authoritative.values : currentTargetValues;
      const sourceKey = JSON.stringify(canonical(targetValues));
      return { entry, targetValues, sourceKey };
    })
    .filter(({ entry, targetValues, sourceKey }) => needsSync(entry.store, targetValues, entry.stored, sourceKey))
    .map(async ({ entry, targetValues, sourceKey }) => {
      const saved = await writeCompatible(entry.store, entry.stored, targetValues);
      if (saved) triedSyncState.set(entry.store, { revision: entry.stored.revision, sourceKey });
      return saved;
    });
  return (await Promise.all(writes)).some(Boolean);
}
