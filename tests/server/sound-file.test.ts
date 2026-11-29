import { mkdtemp, mkdir, open, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createSoundLoader } from "../../server/sound-file";
import { MAX_SOUND_BYTES } from "../../shared/contracts";

let directory: string;
const wav = Buffer.from("RIFF1234WAVE");
beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), "alerts-sound-")); });
afterEach(async () => { await rm(directory, { recursive: true, force: true }); });

it.each([
  ["test.WAV", wav, "audio/wav"],
  ["tag.mp3", Buffer.from("ID3"), "audio/mpeg"],
  ["frame.mp3", Buffer.from([0xff, 0xfb]), "audio/mpeg"],
] as const)("loads %s", async (name, bytes, mimeType) => {
  const path = join(directory, name);
  await writeFile(path, bytes);
  expect(await createSoundLoader()(path)).toEqual({ ok: true, base64: bytes.toString("base64"), mimeType });
});

it("distinguishes unsupported paths and I/O failures", async () => {
  const load = createSoundLoader();
  const folder = join(directory, "folder.wav");
  const invalid = join(directory, "invalid.wav");
  const large = join(directory, "large.wav");
  await mkdir(folder);
  await writeFile(invalid, "RIFF");
  await writeFile(large, Buffer.alloc(MAX_SOUND_BYTES + 1));
  const unreadable = createSoundLoader(async () => { throw Object.assign(new Error("access"), { code: "EACCES" }); });
  expect(await load("test.wav")).toEqual({ ok: false, error: "not-absolute" });
  expect(await load(join(directory, "test.txt"))).toEqual({ ok: false, error: "unsupported-type" });
  expect(await load(join(directory, "missing.wav"))).toEqual({ ok: false, error: "not-found" });
  expect(await load(folder)).toEqual({ ok: false, error: "not-a-file" });
  expect(await load(invalid)).toEqual({ ok: false, error: "invalid-audio" });
  expect(await load(large)).toEqual({ ok: false, error: "too-large" });
  expect(await unreadable(invalid)).toEqual({ ok: false, error: "read-failed" });
});

it("caps the read when the file has grown since stat", async () => {
  const path = join(directory, "grown.wav");
  await writeFile(path, Buffer.alloc(MAX_SOUND_BYTES + 50));
  const load = createSoundLoader(async (name) => {
    const handle = await open(name);
    const stats = await handle.stat();
    stats.size = 12;
    vi.spyOn(handle, "stat").mockResolvedValue(stats);
    return handle;
  });
  expect(await load(path)).toEqual({ ok: false, error: "too-large" });
});

it("caches unchanged bytes, re-reads changed files, and evicts the oldest path", async () => {
  const read = vi.fn();
  const load = createSoundLoader(async (name) => {
    const handle = await open(name);
    const original = handle.read.bind(handle);
    vi.spyOn(handle, "read").mockImplementation((...args) => {
      read(name);
      return original(...args);
    });
    return handle;
  });
  const paths = Array.from({ length: 4 }, (_, i) => join(directory, i + ".wav"));
  for (const path of paths) await writeFile(path, wav);
  const oldest = paths[0];
  await load(oldest);
  read.mockClear();
  expect(await load(oldest)).toMatchObject({ ok: true, base64: wav.toString("base64") });
  expect(read).not.toHaveBeenCalled();
  const changed = Buffer.from("RIFFabcdWAVE");
  await writeFile(oldest, changed);
  await utimes(oldest, 1, 1);
  expect(await load(oldest)).toMatchObject({ ok: true, base64: changed.toString("base64") });
  for (const path of paths.slice(1)) await load(path);
  read.mockClear();
  await load(oldest);
  expect(read).toHaveBeenCalledWith(oldest);
});

it.each([["wav", wav], ["mp3", Buffer.from("ID3")]] as const)(
  "requires exact ASCII marker bytes in a %s header",
  async (extension, original) => {
    const bytes = Buffer.from(original);
    bytes[0] |= 0x80;
    const path = join(directory, "invalid." + extension);
    await writeFile(path, bytes);
    expect(await createSoundLoader()(path)).toEqual({ ok: false, error: "invalid-audio" });
  },
);
