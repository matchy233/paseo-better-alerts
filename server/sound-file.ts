import { open, type FileHandle } from "node:fs/promises";
import { extname, isAbsolute } from "node:path";
import { MAX_SOUND_BYTES, type LoadSoundResult, type SoundError } from "../shared/contracts";

const MIME_TYPES = { ".wav": "audio/wav", ".mp3": "audio/mpeg" } as const;
type LoadedSound = Extract<LoadSoundResult, { ok: true }>;
type MimeType = LoadedSound["mimeType"];

interface CacheEntry {
  mtimeMs: number;
  size: number;
  sound: LoadedSound;
}

function mimeFor(path: string): MimeType | undefined {
  const extension = extname(path).toLowerCase();
  if (extension === ".wav" || extension === ".mp3") return MIME_TYPES[extension];
}

function validHeader(bytes: Buffer, mimeType: MimeType): boolean {
  if (mimeType === "audio/wav") {
    return bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WAVE";
  }
  return bytes.toString("latin1", 0, 3) === "ID3" || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0);
}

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

async function loadFile(file: FileHandle, path: string, mimeType: MimeType, cache: Map<string, CacheEntry>): Promise<LoadSoundResult> {
  const stats = await file.stat();
  const { size, mtimeMs } = stats;
  if (!stats.isFile()) return { ok: false, error: "not-a-file" };
  const cached = cache.get(path);
  if (cached?.mtimeMs === mtimeMs && cached.size === size) return cached.sound;
  if (size > MAX_SOUND_BYTES) return { ok: false, error: "too-large" };
  const bytes = await readBounded(file);
  if (bytes.length > MAX_SOUND_BYTES) return { ok: false, error: "too-large" };
  if (!validHeader(bytes, mimeType)) return { ok: false, error: "invalid-audio" };

  const sound: LoadedSound = { ok: true, base64: bytes.toString("base64"), mimeType };
  storeSound(cache, path, { mtimeMs, size, sound });
  return sound;
}

export function createSoundLoader(openFile: (path: string) => Promise<FileHandle> = open) {
  const cache = new Map<string, CacheEntry>();
  return async function load(path: string): Promise<LoadSoundResult> {
    if (!isAbsolute(path)) return { ok: false, error: "not-absolute" };
    const mimeType = mimeFor(path);
    if (!mimeType) return { ok: false, error: "unsupported-type" };

    try {
      const file = await openFile(path);
      try {
        return await loadFile(file, path, mimeType, cache);
      } finally {
        await file.close();
      }
    } catch (error) {
      return { ok: false, error: fileError(error) };
    }
  };
}
