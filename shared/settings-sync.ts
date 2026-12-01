import type { AlertSettings } from "./settings";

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

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical((value as Record<string, unknown>)[key])]));
}

function same(left: AlertSettings, right: AlertSettings): boolean {
  return JSON.stringify(canonical(left)) === JSON.stringify(canonical(right));
}

const readSafely = (store: SettingsStore) => store.read().catch(() => null);

/** Returns whether it wrote. */
export async function copySettings(from: SettingsStore, to: SettingsStore): Promise<boolean> {
  const source = (await readSafely(from))?.values;
  if (!source) return false;
  const target = await readSafely(to);
  if (!target || (target.values && same(source, target.values))) return false;
  return to.write(target.revision, source).catch(() => false);
}
