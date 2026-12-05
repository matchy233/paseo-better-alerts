import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createSoundLoader } from "../../server/sound-file";

let directory: string;
beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), "alerts-aiff-")); });
afterEach(async () => { await rm(directory, { recursive: true, force: true }); });

function chunk(id: string, data: Buffer): Buffer {
  const size = Buffer.alloc(4);
  size.writeUInt32BE(data.length);
  return Buffer.concat([Buffer.from(id), size, data, Buffer.alloc(data.length % 2)]);
}

function extended(rate: number): Buffer {
  const bytes = Buffer.alloc(10);
  if (rate === 0) return bytes;
  const exponent = Math.floor(Math.log2(rate));
  bytes.writeUInt16BE(16383 + exponent, 0);
  bytes.writeBigUInt64BE(BigInt(rate) << BigInt(63 - exponent), 2);
  return bytes;
}

function common({ channels = 1, frames = 2, bits = 16, rate = 48000 } = {}): Buffer {
  const head = Buffer.alloc(8);
  head.writeInt16BE(channels, 0);
  head.writeUInt32BE(frames, 2);
  head.writeInt16BE(bits, 6);
  return chunk("COMM", Buffer.concat([head, extended(rate)]));
}

function soundData(samples: number[], offset = 0): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(offset, 0);
  return chunk("SSND", Buffer.concat([head, Buffer.alloc(offset), Buffer.from(samples)]));
}

function aiff(chunks: Buffer[], type = "AIFF"): Buffer {
  return chunk("FORM", Buffer.concat([Buffer.from(type), ...chunks]));
}

async function load(bytes: Buffer, name = "sound.aiff") {
  const path = join(directory, name);
  await writeFile(path, bytes);
  return createSoundLoader()(path);
}

async function loadWav(bytes: Buffer, name?: string) {
  const result = await load(bytes, name);
  if (!result.ok) throw new Error(result.error);
  expect(result.mimeType).toBe("audio/wav");
  const wav = Buffer.from(result.base64, "base64");
  expect([wav.toString("latin1", 0, 4), wav.toString("latin1", 8, 16), wav.toString("latin1", 36, 40)]).toEqual(["RIFF", "WAVEfmt ", "data"]);
  expect(wav.readUInt32LE(4)).toBe(wav.length - 8);
  return {
    format: wav.readUInt16LE(20),
    channels: wav.readUInt16LE(22),
    rate: wav.readUInt32LE(24),
    byteRate: wav.readUInt32LE(28),
    blockAlign: wav.readUInt16LE(32),
    bits: wav.readUInt16LE(34),
    data: [...wav.subarray(44, 44 + wav.readUInt32LE(40))],
  };
}

it.each([
  [8, [0x00, 0x7f, 0x80, 0xff], [0x80, 0xff, 0x00, 0x7f]],
  [16, [1, 2, 3, 4, 5, 6, 7, 8], [2, 1, 4, 3, 6, 5, 8, 7]],
  [24, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], [3, 2, 1, 6, 5, 4, 9, 8, 7, 12, 11, 10]],
  [32, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16], [4, 3, 2, 1, 8, 7, 6, 5, 12, 11, 10, 9, 16, 15, 14, 13]],
] as const)("converts %i-bit big-endian AIFF to a little-endian PCM WAV", async (bits, big, little) => {
  const bytes = aiff([common({ channels: 2, bits }), soundData([...big])]);
  const width = bits / 8;
  expect(await loadWav(bytes)).toEqual({
    format: 1, channels: 2, rate: 48000, byteRate: 96000 * width, blockAlign: 2 * width, bits, data: [...little],
  });
});

it("reads .aif files with other chunks, a data offset, odd lengths, and only the declared frames", async () => {
  const bytes = aiff([
    chunk("NAME", Buffer.from("odd")),
    soundData([0, 1, 2, 3], 3),
    common({ frames: 3, bits: 8, rate: 22050 }),
  ]);
  expect(await loadWav(bytes, "short.AIF")).toMatchObject({ rate: 22050, channels: 1, data: [0x80, 0x81, 0x82] });
});

it.each([
  ["the lowest sample rate", { frames: 0, rate: 1 }],
  ["the largest block and byte rate", { channels: 21845, bits: 24, rate: 65537, frames: 0 }],
])("accepts %s a WAV header can describe", async (_name, format) => {
  expect(await loadWav(aiff([common(format), soundData([])]))).toMatchObject({ rate: format.rate, data: [] });
});

it.each([
  ["compressed AIFC", aiff([common(), soundData([0, 0, 0, 0])], "AIFC")],
  ["another container", Buffer.from("RIFF1234WAVE")],
  ["no COMM chunk", aiff([soundData([0, 0, 0, 0])])],
  ["no SSND chunk", aiff([common()])],
  ["a short COMM chunk", aiff([chunk("COMM", Buffer.alloc(8)), soundData([0, 0, 0, 0])])],
  ["a short SSND chunk", aiff([common(), chunk("SSND", Buffer.alloc(4))])],
  ["fewer samples than declared", aiff([common({ frames: 3 }), soundData([0, 0, 0, 0])])],
  ["a data offset past the end", aiff([common(), chunk("SSND", Buffer.from([0, 0, 0, 99, 0, 0, 0, 0]))])],
  ["a truncated chunk", aiff([common(), soundData([0, 0, 0, 0])]).subarray(0, -2)],
  ["no channels", aiff([common({ channels: 0 }), soundData([0, 0, 0, 0])])],
  ["a 12-bit sample size", aiff([common({ bits: 12 }), soundData([0, 0, 0, 0])])],
  ["a sample rate WAV cannot hold", aiff([common({ rate: 2 ** 33 }), soundData([0, 0, 0, 0])])],
  ["a zero sample rate", aiff([common({ rate: 0 }), soundData([0, 0, 0, 0])])],
  ["a block WAV cannot hold", aiff([common({ channels: 16384, bits: 32, frames: 0 }), soundData([])])],
  ["a byte rate WAV cannot hold", aiff([common({ channels: 21845, bits: 24, rate: 65538, frames: 0 }), soundData([])])],
])("rejects %s", async (_name, bytes) => {
  expect(await load(bytes)).toEqual({ ok: false, error: "invalid-audio" });
});
