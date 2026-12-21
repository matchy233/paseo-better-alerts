import { AlertSettingsSchema, stampSettings, type AlertSettings } from "../../shared/settings";

// Paseo's PluginSettingsStore returns revision "missing" when alerts.json does not exist on disk.
export const MISSING_REVISION = "missing";

export interface StoredSettings {
  revision: string;
  /** Null when the stored values fail the schema. */
  values: AlertSettings | null;
}

export interface SettingsStore {
  /** Null when the daemon cannot be reached. */
  read(): Promise<StoredSettings | null>;
  write(revision: string, values: AlertSettings): Promise<boolean>;
}

export interface PersistedSettings {
  revision: string;
  values: AlertSettings;
}

// Tracks revisions where a timestamp-only write did not change stored content (older daemons strip updatedAt).
const triedTimestampRevision = new WeakMap<SettingsStore, string>();

export function isPersisted(stored: StoredSettings): stored is PersistedSettings {
  return stored.revision !== MISSING_REVISION && stored.values !== null;
}

// Older WindowPeer builds omit updatedAt; normalize missing values to 0.
function updatedAtOf(settings: AlertSettings): number {
  return settings.updatedAt ?? 0;
}

function canonical(value: unknown): unknown {
  if (!value || typeof value !== "object") return value;
  const entries = new Map(Object.entries(value));
  return Object.fromEntries([...entries.keys()].sort().map((key) => [key, canonical(entries.get(key))]));
}

function samePreferences(left: AlertSettings, right: AlertSettings): boolean {
  const { updatedAt: _left, ...leftPrefs } = left;
  const { updatedAt: _right, ...rightPrefs } = right;
  return JSON.stringify(canonical(leftPrefs)) === JSON.stringify(canonical(rightPrefs));
}

export function pickAuthoritative(snapshots: readonly StoredSettings[]): AlertSettings | null {
  let best: AlertSettings | null = null;
  for (const snapshot of snapshots) {
    if (!isPersisted(snapshot)) continue;
    if (!best || updatedAtOf(snapshot.values) > updatedAtOf(best)) best = snapshot.values;
  }
  return best;
}

function needsSync(store: SettingsStore, authoritative: AlertSettings, target: StoredSettings): boolean {
  if (!isPersisted(target)) return true;
  if (!samePreferences(authoritative, target.values)) return true;
  if (updatedAtOf(target.values) === updatedAtOf(authoritative)) return false;
  return triedTimestampRevision.get(store) !== target.revision;
}

const readSafely = (store: SettingsStore) => store.read().catch(() => null);

/** Parses a Paseo settings read response, keeping missing stores null so legacy peers never copy defaults. */
export function parseStoredSettings(result: { status: string; revision: string; values?: unknown }): StoredSettings {
  if (result.revision === MISSING_REVISION) return { revision: MISSING_REVISION, values: null };
  const parsed = AlertSettingsSchema.safeParse(result.status === "ready" ? result.values : undefined);
  return { revision: result.revision, values: parsed.success ? parsed.data : null };
}

/** Resolves stored values, falling back to schema defaults only for an uninitialized missing store. */
export function effectiveSettings(stored: StoredSettings | null): AlertSettings | null {
  if (!stored) return null;
  if (stored.values) return stored.values;
  return stored.revision === MISSING_REVISION ? AlertSettingsSchema.parse({}) : null;
}

/** Returns the new muted state, or null when the store could not be changed. */
export async function toggleMuted(store: SettingsStore, now: () => number = Date.now): Promise<boolean | null> {
  const stored = await readSafely(store);
  const base = effectiveSettings(stored);
  if (!stored || !base) return null;
  const muted = !base.muted;
  const next = stampSettings({ ...base, updatedAt: updatedAtOf(base) }, { muted }, now());
  const saved = await store.write(stored.revision, next).catch(() => false);
  return saved ? muted : null;
}

/** Reconciles ranked stores to the newest persisted copy; returns whether any store was written. */
export async function reconcileSettings(stores: readonly SettingsStore[]): Promise<boolean> {
  const entries = (await Promise.all(stores.map(async (store) => ({ store, stored: await readSafely(store) }))))
    .filter((entry): entry is { store: SettingsStore; stored: StoredSettings } => entry.stored !== null);
  const authoritative = pickAuthoritative(entries.map((entry) => entry.stored));
  if (!authoritative) return false;
  const writes = entries
    .filter((entry) => needsSync(entry.store, authoritative, entry.stored))
    .map(async (entry) => {
      const timestampOnly = isPersisted(entry.stored) && samePreferences(authoritative, entry.stored.values);
      const saved = await entry.store.write(entry.stored.revision, authoritative).catch(() => false);
      if (saved && timestampOnly) triedTimestampRevision.set(entry.store, entry.stored.revision);
      return saved;
    });
  return (await Promise.all(writes)).some(Boolean);
}
