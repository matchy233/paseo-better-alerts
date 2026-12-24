import { constants } from "node:fs";
import { lstat, open, readdir, readFile, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { z } from "zod";
import {
  MAX_NOTIFICATION_SOUND_BYTES,
  type LoadSoundResult,
  type NotificationSoundsInfo,
  type NotificationSoundsInfoInput,
  type ResolveNotificationSoundInput,
  type ResolveNotificationSoundResult,
  type SystemSound,
} from "../shared/contracts";
import type { AlertKind } from "../shared/settings";
import {
  CLASSIC_SOUNDS,
  detectNotificationAudioMime,
  isSupportedNotificationAudioExt,
  scaleMp3,
  scaleWav,
  synthesizeClassicSound,
  volumeToGain,
} from "./audio-scale";

export const NS_PLUGIN_ID = "notification-sounds";
export const NS_PREFIX = "ns:";
export const NS_BUNDLED_PREFIX = "ns:bundled:";
export const NS_CUSTOM_PREFIX = "ns:custom:";
export const NS_BUILTIN_PREFIX = "ns:builtin:";

const MAX_BUNDLED_SOURCE_BYTES = 16 * 1024 * 1024;
const MAX_CUSTOM_DEPTH = 4;
const MAX_CUSTOM_SOUNDS = 5000;

type NotificationEventId = "finished" | "error" | "permission" | "question" | "plan";

const EVENT_MAP: Partial<Record<AlertKind, NotificationEventId>> = {
  needsInput: "permission",
  question: "question",
  planReady: "plan",
  error: "error",
  completion: "finished",
};

const DEFAULT_EVENT_SOUNDS: Record<NotificationEventId, { enabled: boolean; sound: string }> = {
  finished: { enabled: true, sound: "bundled:UI/Gentle mallet task completed" },
  error: { enabled: true, sound: "bundled:UI/Low two-note fail thud" },
  permission: { enabled: true, sound: "bundled:UI/Woody two-tone chat knock" },
  question: { enabled: true, sound: "bundled:UI/Hollow chat bubble pop" },
  plan: { enabled: true, sound: "bundled:UI/Bright two-note confirmation chime" },
};

const BundledSoundEntrySchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  section: z.string().min(1),
});
export type BundledSoundEntry = z.infer<typeof BundledSoundEntrySchema>;

const NotificationEventSchema = (id: NotificationEventId) =>
  z
    .object({
      enabled: z.boolean().default(DEFAULT_EVENT_SOUNDS[id].enabled),
      sound: z.string().min(1).default(DEFAULT_EVENT_SOUNDS[id].sound),
    })
    .prefault({});

const NotificationRuleSchema = z.object({
  mode: z.enum(["muted", "custom"]).default("custom"),
  events: z.record(z.string(), z.string()).default({}),
});

const NotificationSettingsValuesSchema = z.object({
  enabled: z.boolean().default(true),
  volume: z.number().min(0).max(100).default(70),
  events: z
    .object({
      finished: NotificationEventSchema("finished"),
      error: NotificationEventSchema("error"),
      permission: NotificationEventSchema("permission"),
      question: NotificationEventSchema("question"),
      plan: NotificationEventSchema("plan"),
    })
    .prefault({}),
  projectRules: z.record(z.string(), NotificationRuleSchema).default({}),
  providerRules: z.record(z.string(), NotificationRuleSchema).default({}),
});
type NotificationSettingsValues = z.infer<typeof NotificationSettingsValuesSchema>;

export interface NotificationSoundsService {
  inspect(input?: NotificationSoundsInfoInput): Promise<NotificationSoundsInfo>;
  loadRef(ref: string, volume?: number): Promise<LoadSoundResult>;
  resolve(input: ResolveNotificationSoundInput): Promise<ResolveNotificationSoundResult>;
}

export interface NotificationSoundsOptions {
  paseoHome?: string;
  /** Test seam invoked after pre-open path checks and before open() to verify TOCTOU confinement. */
  beforeCustomOpen?: (target: string) => Promise<void> | void;
}

export function isNotificationSoundRef(value: string): boolean {
  return value.startsWith(NS_BUNDLED_PREFIX) || value.startsWith(NS_CUSTOM_PREFIX) || value.startsWith(NS_BUILTIN_PREFIX);
}

function defaultPaseoHome(): string {
  return process.env.PASEO_HOME?.trim() || path.join(homedir(), ".paseo");
}

function isTrailingComma(text: string, commaIndex: number): boolean {
  let next = commaIndex + 1;
  while (next < text.length && /\s/.test(text[next])) next++;
  return text[next] === "}" || text[next] === "]";
}

function extractLiteral(text: string, marker: string, openChar: "[" | "{", closeChar: "]" | "}"): string | null {
  const markerIndex = text.indexOf(marker);
  const assignIndex = markerIndex >= 0 ? text.indexOf("=", markerIndex) : -1;
  const start = assignIndex >= 0 ? text.indexOf(openChar, assignIndex) : -1;
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  const out: string[] = [];
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      out.push(ch);
      escaped = !escaped && ch === "\\";
      if (!escaped && ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out.push(ch);
      continue;
    }
    if (ch === openChar) depth++;
    else if (ch === closeChar && --depth === 0) {
      out.push(ch);
      return out.join("");
    }
    if (ch !== "," || !isTrailingComma(text, i)) out.push(ch);
  }
  return null;
}

export function parseBundledSoundsSource(text: string): BundledSoundEntry[] {
  const literal = extractLiteral(text, "BUNDLED_SOUNDS", "[", "]");
  if (!literal) return [];
  try {
    const parsed: unknown = JSON.parse(literal);
    if (!Array.isArray(parsed)) return [];
    const results: BundledSoundEntry[] = [];
    for (const item of parsed) {
      const checked = BundledSoundEntrySchema.safeParse(item);
      if (checked.success) results.push(checked.data);
    }
    return results;
  } catch {
    return [];
  }
}

export function parseBundledAudioSource(text: string): ReadonlyMap<string, string> {
  const map = new Map<string, string>();
  const literal = extractLiteral(text, "BUNDLED_AUDIO", "{", "}");
  if (!literal) return map;
  try {
    const parsed: unknown = JSON.parse(literal);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return map;
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === "string" && value.length > 0) map.set(key, value);
    }
    return map;
  } catch {
    return map;
  }
}

async function readTextBounded(filePath: string, maxBytes: number): Promise<{ text: string; mtimeMs: number; size: number } | null> {
  try {
    const info = await stat(filePath);
    if (!info.isFile() || info.size > maxBytes) return null;
    const text = await readFile(filePath, "utf8");
    return { text, mtimeMs: info.mtimeMs, size: info.size };
  } catch {
    return null;
  }
}

async function isNotificationSoundsDir(dir: string): Promise<boolean> {
  const manifest = await readTextBounded(path.join(dir, "paseo-plugin.json"), 65_536);
  if (!manifest) return false;
  try {
    const parsed: unknown = JSON.parse(manifest.text);
    return typeof parsed === "object" && parsed !== null && "id" in parsed && parsed.id === NS_PLUGIN_ID;
  } catch {
    return false;
  }
}

interface PluginInstall {
  dir: string;
  enabled: boolean;
}

async function resolveConfigEntry(entry: unknown): Promise<PluginInstall | null> {
  if (!entry || typeof entry !== "object") return null;
  const pluginPath = "path" in entry && typeof entry.path === "string" ? entry.path : null;
  if (!pluginPath || !path.isAbsolute(pluginPath)) return null;
  if (!(await isNotificationSoundsDir(pluginPath))) return null;
  const enabled = !("enabled" in entry) || entry.enabled !== false;
  return { dir: pluginPath, enabled };
}

async function findInstallFromConfig(paseoHome: string): Promise<PluginInstall | null> {
  const raw = await readTextBounded(path.join(paseoHome, "config.json"), 2 * 1024 * 1024);
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw.text);
    const plugins = parsed && typeof parsed === "object" && "plugins" in parsed ? parsed.plugins : null;
    if (!plugins || typeof plugins !== "object" || Array.isArray(plugins)) return null;
    const map = plugins as Record<string, unknown>;
    const ordered = map[NS_PLUGIN_ID] !== undefined ? [map[NS_PLUGIN_ID], ...Object.values(map)] : Object.values(map);
    for (const entry of ordered) {
      const found = await resolveConfigEntry(entry);
      if (found) return found;
    }
    return null;
  } catch {
    return null;
  }
}

async function findInNodeModules(nodeModules: string): Promise<string | null> {
  const packages = await readdir(nodeModules).catch((): string[] => []);
  for (const pkg of packages) {
    const candidate = path.join(nodeModules, pkg);
    if (!pkg.startsWith("@")) {
      if (await isNotificationSoundsDir(candidate)) return candidate;
      continue;
    }
    const scoped = await readdir(candidate).catch((): string[] => []);
    for (const sub of scoped) {
      const scopedCandidate = path.join(candidate, sub);
      if (await isNotificationSoundsDir(scopedCandidate)) return scopedCandidate;
    }
  }
  return null;
}

async function findInstallFromPluginsDir(paseoHome: string): Promise<PluginInstall | null> {
  const base = path.join(paseoHome, "plugins", NS_PLUGIN_ID);
  const names = await readdir(base).catch((): string[] => []);
  const versions = await Promise.all(
    names.map(async (name) => ({ name, mtimeMs: (await stat(path.join(base, name)).catch(() => null))?.mtimeMs ?? 0 })),
  );
  versions.sort((left, right) => right.mtimeMs - left.mtimeMs || right.name.localeCompare(left.name));
  for (const { name: version } of versions) {
    const checkout = path.join(base, version, "checkout");
    if (await isNotificationSoundsDir(checkout)) return { dir: checkout, enabled: false };
    const fromModules = await findInNodeModules(path.join(base, version, "node_modules"));
    if (fromModules) return { dir: fromModules, enabled: false };
  }
  return null;
}

async function resolveCustomFolder(paseoHome: string): Promise<string | null> {
  try {
    const parent = await realpath(paseoHome);
    const folder = path.join(parent, NS_PLUGIN_ID);
    const info = await lstat(folder);
    if (!info.isDirectory() || info.isSymbolicLink()) return null;
    return await realpath(folder);
  } catch {
    return null;
  }
}

const WINDOWS_RESERVED_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;

function validSegment(segment: string): boolean {
  return (
    segment.length > 0 &&
    segment !== "." &&
    segment !== ".." &&
    !segment.startsWith(".") &&
    !segment.endsWith(".") &&
    !segment.endsWith(" ") &&
    !/[\\/:\0]/.test(segment) &&
    !WINDOWS_RESERVED_NAME.test(segment)
  );
}

function displayFileName(fileName: string): string {
  return path.basename(fileName, path.extname(fileName)).replace(/[-_]+/g, " ").trim() || fileName;
}

async function walkCustomSounds(folder: string, limit = MAX_CUSTOM_SOUNDS): Promise<SystemSound[]> {
  const sounds: SystemSound[] = [];
  async function visit(dir: string, relative: string[]): Promise<void> {
    if (sounds.length >= limit) return;
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (sounds.length >= limit || !validSegment(entry.name) || entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      const nextRel = [...relative, entry.name];
      if (entry.isDirectory()) {
        if (relative.length < MAX_CUSTOM_DEPTH) await visit(full, nextRel);
        continue;
      }
      if (!entry.isFile() || !isSupportedNotificationAudioExt(path.extname(entry.name))) continue;
      const info = await lstat(full).catch(() => null);
      if (!info || !info.isFile() || info.isSymbolicLink() || info.size > MAX_NOTIFICATION_SOUND_BYTES) continue;
      const category = relative.join(" / ");
      const label = category
        ? `Notification sounds · Custom / ${category}: ${displayFileName(entry.name)}`
        : `Notification sounds · Custom: ${displayFileName(entry.name)}`;
      sounds.push({ name: label, path: `${NS_CUSTOM_PREFIX}${nextRel.join("/")}` });
    }
  }
  await visit(folder, []);
  return sounds.sort((left, right) => left.name.localeCompare(right.name));
}

interface VerifiedConfinedFile {
  target: string;
  dev: bigint;
  ino: bigint;
}

function sameFileIdentity(left: { dev: bigint; ino: bigint }, right: { dev: bigint; ino: bigint }): boolean {
  return left.ino !== 0n && left.dev === right.dev && left.ino === right.ino;
}

async function verifyConfinedFile(
  folder: string,
  segments: readonly string[],
): Promise<VerifiedConfinedFile | LoadSoundResult> {
  const rootInfo = await lstat(folder, { bigint: true }).catch(() => null);
  if (!rootInfo || !rootInfo.isDirectory() || rootInfo.isSymbolicLink()) return { ok: false, error: "not-a-file" };
  const canonicalRoot = await realpath(folder).catch(() => null);
  if (canonicalRoot !== folder) return { ok: false, error: "not-a-file" };

  let current = folder;
  for (const segment of segments.slice(0, -1)) {
    current = path.join(current, segment);
    const dirInfo = await lstat(current, { bigint: true }).catch(() => null);
    if (!dirInfo) return { ok: false, error: "not-found" };
    if (!dirInfo.isDirectory() || dirInfo.isSymbolicLink()) return { ok: false, error: "not-a-file" };
  }
  const target = path.join(current, segments[segments.length - 1]);
  const fileInfo = await lstat(target, { bigint: true }).catch(() => null);
  if (!fileInfo) return { ok: false, error: "not-found" };
  if (!fileInfo.isFile() || fileInfo.isSymbolicLink()) return { ok: false, error: "not-a-file" };
  if (fileInfo.size > BigInt(MAX_NOTIFICATION_SOUND_BYTES)) return { ok: false, error: "too-large" };

  const canonicalTarget = await realpath(target).catch(() => null);
  if (!canonicalTarget) return { ok: false, error: "not-a-file" };
  const rel = path.relative(folder, canonicalTarget);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return { ok: false, error: "not-a-file" };
  return { target: canonicalTarget, dev: fileInfo.dev, ino: fileInfo.ino };
}

function openFailure(error: unknown): LoadSoundResult {
  const code = typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
  if (code === "ELOOP") return { ok: false, error: "not-a-file" };
  if (code === "ENOENT") return { ok: false, error: "not-found" };
  return { ok: false, error: "read-failed" };
}

async function readConfinedHandle(
  folder: string,
  segments: readonly string[],
  expected: VerifiedConfinedFile,
  beforeCustomOpen?: (target: string) => Promise<void> | void,
): Promise<Buffer | LoadSoundResult> {
  await beforeCustomOpen?.(expected.target);
  // O_NOFOLLOW refuses symlink leaves atomically on POSIX; O_NONBLOCK prevents blocking on swapped FIFOs.
  const openFlags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
  let handle;
  try {
    handle = await open(expected.target, openFlags);
  } catch (error) {
    return openFailure(error);
  }
  try {
    const statAfter = await handle.stat({ bigint: true });
    if (!statAfter.isFile()) return { ok: false, error: "not-a-file" };
    if (statAfter.size > BigInt(MAX_NOTIFICATION_SOUND_BYTES)) return { ok: false, error: "too-large" };
    // Verify the open handle still matches the pre-open identity and re-walk while the handle pins its inode.
    if (!sameFileIdentity(statAfter, expected)) return { ok: false, error: "not-a-file" };
    const post = await verifyConfinedFile(folder, segments);
    if ("ok" in post || !sameFileIdentity(post, statAfter)) return { ok: false, error: "not-a-file" };
    const buf = Buffer.alloc(Number(statAfter.size) + 1);
    let offset = 0;
    while (offset < buf.length) {
      const { bytesRead } = await handle.read(buf, offset, buf.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    return offset > MAX_NOTIFICATION_SOUND_BYTES ? { ok: false, error: "too-large" } : buf.subarray(0, offset);
  } catch {
    return { ok: false, error: "read-failed" };
  } finally {
    await handle.close();
  }
}

async function readConfinedCustomAudio(
  folder: string,
  id: string,
  beforeCustomOpen?: (target: string) => Promise<void> | void,
): Promise<LoadSoundResult | { bytes: Buffer; ext: string }> {
  const segments = id.split("/");
  if (segments.length === 0 || segments.length > MAX_CUSTOM_DEPTH + 1 || !segments.every(validSegment)) {
    return { ok: false, error: "not-found" };
  }
  const ext = path.extname(segments[segments.length - 1]).toLowerCase();
  if (!isSupportedNotificationAudioExt(ext)) return { ok: false, error: "unsupported-type" };
  const verified = await verifyConfinedFile(folder, segments);
  if ("ok" in verified) return verified;
  const bytes = await readConfinedHandle(folder, segments, verified, beforeCustomOpen);
  return Buffer.isBuffer(bytes) ? { bytes, ext } : bytes;
}

async function readNotificationSettings(paseoHome: string): Promise<{ found: boolean; values: NotificationSettingsValues }> {
  const file = path.join(paseoHome, "plugin-settings", NS_PLUGIN_ID, "sounds.json");
  const raw = await readTextBounded(file, 1024 * 1024);
  if (!raw) return { found: false, values: NotificationSettingsValuesSchema.parse({}) };
  try {
    const parsed: unknown = JSON.parse(raw.text);
    const values =
      typeof parsed === "object" && parsed !== null && "values" in parsed ? parsed.values : parsed;
    const checked = NotificationSettingsValuesSchema.safeParse(values);
    return checked.success
      ? { found: true, values: checked.data }
      : { found: true, values: NotificationSettingsValuesSchema.parse({}) };
  } catch {
    return { found: false, values: NotificationSettingsValuesSchema.parse({}) };
  }
}

function providerIdOf(provider: string | null): string | null {
  const id = provider?.split("/")[0]?.trim();
  return id ? id : null;
}

function resolveMappedSoundRef(
  settings: NotificationSettingsValues,
  event: NotificationEventId,
  provider: string | null,
  projectId: string | null,
): string {
  const project = projectId ? settings.projectRules[projectId] : undefined;
  if (project) {
    if (project.mode === "muted") return "none";
    if (project.events[event]) return project.events[event];
  }
  const providerId = providerIdOf(provider);
  const providerRule = providerId ? settings.providerRules[providerId] : undefined;
  if (providerRule) {
    if (providerRule.mode === "muted") return "none";
    if (providerRule.events[event]) return providerRule.events[event];
  }
  const globalEvent = settings.events[event];
  return globalEvent.enabled ? globalEvent.sound : "none";
}

function scaleAudioForExt(bytes: Buffer, ext: string, volume: number): Buffer {
  const gain = volumeToGain(volume);
  if (gain >= 0.999) return bytes;
  if (ext === ".wav") return scaleWav(bytes, gain);
  if (ext === ".mp3") return scaleMp3(bytes, gain);
  return bytes;
}

class NotificationSounds implements NotificationSoundsService {
  private bundledAudioCache: { path: string; mtimeMs: number; size: number; entries: ReadonlyMap<string, string> } | null = null;
  private bundledCatalogCache: { path: string; mtimeMs: number; size: number; entries: readonly BundledSoundEntry[] } | null = null;

  constructor(private readonly options: NotificationSoundsOptions) {}

  private home(): string {
    return this.options.paseoHome ?? defaultPaseoHome();
  }

  private async findInstall(): Promise<PluginInstall | null> {
    const paseoHome = this.home();
    return (await findInstallFromConfig(paseoHome)) ?? findInstallFromPluginsDir(paseoHome);
  }

  private async readBundledCatalog(pluginDir: string): Promise<readonly BundledSoundEntry[]> {
    const file = path.join(pluginDir, "shared", "bundled-sounds.ts");
    const info = await stat(file).catch(() => null);
    if (!info || !info.isFile() || info.size > MAX_BUNDLED_SOURCE_BYTES) return [];
    const cached = this.bundledCatalogCache;
    if (cached?.path === file && cached.mtimeMs === info.mtimeMs && cached.size === info.size) return cached.entries;
    const text = await readFile(file, "utf8").catch(() => null);
    if (text === null) return [];
    const entries = parseBundledSoundsSource(text);
    this.bundledCatalogCache = { path: file, mtimeMs: info.mtimeMs, size: info.size, entries };
    return entries;
  }

  private async readBundledAudio(pluginDir: string): Promise<ReadonlyMap<string, string>> {
    const file = path.join(pluginDir, "server", "bundled-audio.ts");
    const info = await stat(file).catch(() => null);
    if (!info || !info.isFile() || info.size > MAX_BUNDLED_SOURCE_BYTES) return new Map();
    const cached = this.bundledAudioCache;
    if (cached?.path === file && cached.mtimeMs === info.mtimeMs && cached.size === info.size) return cached.entries;
    const text = await readFile(file, "utf8").catch(() => null);
    if (text === null) return new Map();
    const entries = parseBundledAudioSource(text);
    this.bundledAudioCache = { path: file, mtimeMs: info.mtimeMs, size: info.size, entries };
    return entries;
  }

  private async loadBundled(id: string, volume: number): Promise<LoadSoundResult> {
    const install = await this.findInstall();
    if (!install) return { ok: false, error: "not-found" };
    const data = (await this.readBundledAudio(install.dir)).get(id);
    if (!data) return { ok: false, error: "not-found" };
    const raw = Buffer.from(data, "base64");
    const mimeType = detectNotificationAudioMime(".mp3", raw);
    if (!mimeType) return { ok: false, error: "invalid-audio" };
    return { ok: true, base64: scaleAudioForExt(raw, ".mp3", volume).toString("base64"), mimeType };
  }

  private async loadCustom(id: string, volume: number): Promise<LoadSoundResult> {
    const folder = await resolveCustomFolder(this.home());
    if (!folder) return { ok: false, error: "not-found" };
    const read = await readConfinedCustomAudio(folder, id, this.options.beforeCustomOpen);
    if ("ok" in read) return read;
    const mimeType = detectNotificationAudioMime(read.ext, read.bytes);
    if (!mimeType) return { ok: false, error: "invalid-audio" };
    return { ok: true, base64: scaleAudioForExt(read.bytes, read.ext, volume).toString("base64"), mimeType };
  }

  private loadRawRef(rawRef: string, volume: number): Promise<LoadSoundResult> {
    if (rawRef.startsWith("bundled:")) return this.loadBundled(rawRef.slice("bundled:".length), volume);
    if (rawRef.startsWith("custom:")) return this.loadCustom(rawRef.slice("custom:".length), volume);
    if (rawRef.startsWith("builtin:")) {
      const rendered = synthesizeClassicSound(rawRef.slice("builtin:".length), volume);
      return Promise.resolve(rendered ? { ok: true, ...rendered } : { ok: false, error: "not-found" });
    }
    return Promise.resolve({ ok: false, error: "not-found" });
  }

  async loadRef(ref: string, volume = 100): Promise<LoadSoundResult> {
    return ref.startsWith(NS_PREFIX) ? this.loadRawRef(ref.slice(NS_PREFIX.length), volume) : { ok: false, error: "not-found" };
  }

  async inspect(input?: NotificationSoundsInfoInput): Promise<NotificationSoundsInfo> {
    const includeSounds = input?.includeSounds ?? true;
    const paseoHome = this.home();
    const [install, customFolder, settings] = await Promise.all([
      this.findInstall(),
      resolveCustomFolder(paseoHome),
      readNotificationSettings(paseoHome),
    ]);
    const [bundled, custom] = await Promise.all([
      install && includeSounds ? this.readBundledCatalog(install.dir) : Promise.resolve([]),
      customFolder ? walkCustomSounds(customFolder, includeSounds ? MAX_CUSTOM_SOUNDS : 1) : Promise.resolve([]),
    ]);
    const pluginInstalled = install !== null;
    const hasSounds = pluginInstalled || custom.length > 0;
    const sounds: SystemSound[] = includeSounds
      ? [
          ...custom,
          ...bundled.map((entry) => ({
            name: `Notification sounds · ${entry.section}: ${entry.label}`,
            path: `${NS_BUNDLED_PREFIX}${entry.id}`,
          })),
          ...(pluginInstalled
            ? CLASSIC_SOUNDS.map((entry) => ({
                name: `Notification sounds · Classic: ${entry.label}`,
                path: `${NS_BUILTIN_PREFIX}${entry.id}`,
              }))
            : []),
        ]
      : [];
    return {
      available: hasSounds || settings.found,
      pluginInstalled,
      pluginEnabled: install?.enabled ?? false,
      settingsFound: settings.found,
      settingsEnabled: settings.found ? settings.values.enabled : pluginInstalled,
      hasSounds,
      sounds,
    };
  }

  async resolve(input: ResolveNotificationSoundInput): Promise<ResolveNotificationSoundResult> {
    const mapped = EVENT_MAP[input.kind];
    if (!mapped) return { status: "fallback" };
    const [install, settings] = await Promise.all([this.findInstall(), readNotificationSettings(this.home())]);
    if (!install && !settings.found) return { status: "fallback" };
    if (input.projectLookupFailed || settings.values.volume <= 0) return { status: "silent" };
    const ref = resolveMappedSoundRef(settings.values, mapped, input.provider, input.projectId);
    if (ref === "none") return { status: "silent" };
    const loaded = await this.loadRawRef(ref, settings.values.volume);
    return loaded.ok ? { status: "play", base64: loaded.base64, mimeType: loaded.mimeType } : { status: "fallback" };
  }
}

export function createNotificationSounds(options: NotificationSoundsOptions = {}): NotificationSoundsService {
  return new NotificationSounds(options);
}
