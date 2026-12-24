import { open, type FileHandle } from "node:fs/promises";
import { extname, isAbsolute } from "node:path";
import { MAX_SOUND_BYTES, type LoadSoundResult, type SoundError } from "../shared/contracts";
import { aiffToWav } from "./aiff";
import { isNotificationSoundRef, type NotificationSoundsService } from "./notification-sounds";

type LoadedSound = Extract<LoadSoundResult, { ok: true }>;

interface SoundFormat {
  mimeType: LoadedSound["mimeType"];
  /** The bytes to play, or null when the file is not what its extension says. */
  decode(bytes: Buffer): Buffer | null;
}

interface CacheEntry {
  mtimeMs: number;
  size: number;
  sound: LoadedSound;
}

const WAV: SoundFormat = {
  mimeType: "audio/wav",
  decode: (bytes) => bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WAVE" ? bytes : null,
};
const MP3: SoundFormat = {
  mimeType: "audio/mpeg",
  decode: (bytes) =>
    bytes.toString("latin1", 0, 3) === "ID3" || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) ? bytes : null,
};
const AIFF: SoundFormat = { mimeType: "audio/wav", decode: aiffToWav };
const FORMATS: ReadonlyMap<string, SoundFormat> = new Map([
  [".wav", WAV], [".mp3", MP3], [".aiff", AIFF], [".aif", AIFF],
]);

async function readBounded(file: FileHandle): Promise<Buffer> {
  const bytes = Buffer.alloc(MAX_SOUND_BYTES + 1);
  let offset = 0;
  while (offset < bytes.length) {
    const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
    if (!bytesRead) break;
    offset += bytesRead;
  }
  return bytes.subarray(0, offset);
}

function errorCode(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "code" in error && typeof error.code === "string" ? error.code : undefined;
}

function fileError(error: unknown): SoundError {
  const code = errorCode(error);
  if (code === "ENOENT" || code === "ENOTDIR") return "not-found";
  if (code === "EISDIR") return "not-a-file";
  return "read-failed";
}

function storeSound(cache: Map<string, CacheEntry>, path: string, entry: CacheEntry): void {
  cache.set(path, entry);
  const oldest = cache.keys().next();
  if (cache.size > 3 && !oldest.done) cache.delete(oldest.value);
}

async function loadFile(file: FileHandle, path: string, format: SoundFormat, cache: Map<string, CacheEntry>): Promise<LoadSoundResult> {
  const stats = await file.stat();
  const { size, mtimeMs } = stats;
  if (!stats.isFile()) return { ok: false, error: "not-a-file" };
  const cached = cache.get(path);
  if (cached?.mtimeMs === mtimeMs && cached.size === size) return cached.sound;
  if (size > MAX_SOUND_BYTES) return { ok: false, error: "too-large" };
  const bytes = await readBounded(file);
  if (bytes.length > MAX_SOUND_BYTES) return { ok: false, error: "too-large" };
  const audio = format.decode(bytes);
  if (!audio) return { ok: false, error: "invalid-audio" };

  const sound: LoadedSound = { ok: true, base64: audio.toString("base64"), mimeType: format.mimeType };
  storeSound(cache, path, { mtimeMs, size, sound });
  return sound;
}

export function createSoundLoader(
  openFile: (path: string) => Promise<FileHandle> = open,
  notificationSounds?: NotificationSoundsService,
) {
  const cache = new Map<string, CacheEntry>();
  return async function load(path: string): Promise<LoadSoundResult> {
    if (notificationSounds && isNotificationSoundRef(path)) {
      return notificationSounds.loadRef(path);
    }
    if (!isAbsolute(path)) return { ok: false, error: "not-absolute" };
    const format = FORMATS.get(extname(path).toLowerCase());
    if (!format) return { ok: false, error: "unsupported-type" };

    try {
      const file = await openFile(path);
      try {
        return await loadFile(file, path, format, cache);
      } finally {
        await file.close();
      }
    } catch (error) {
      return { ok: false, error: fileError(error) };
    }
  };
}
