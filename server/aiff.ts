const BIT_DEPTHS: ReadonlySet<number> = new Set([8, 16, 24, 32]);

interface PcmFormat {
  channels: number;
  frames: number;
  bits: number;
  rate: number;
}

function readChunks(bytes: Buffer): Map<string, Buffer> | null {
  // "AIFC", the compressed variant, is refused here.
  if (bytes.toString("latin1", 0, 4) !== "FORM" || bytes.toString("latin1", 8, 12) !== "AIFF") return null;
  const chunks = new Map<string, Buffer>();
  for (let at = 12; at + 8 <= bytes.length;) {
    const end = at + 8 + bytes.readUInt32BE(at + 4);
    if (end > bytes.length) return null;
    chunks.set(bytes.toString("latin1", at, at + 4), bytes.subarray(at + 8, end));
    at = end + (end % 2);
  }
  return chunks;
}

// IEEE 754 80-bit extended: sign and 15-bit exponent, then a mantissa with an explicit integer bit.
function readExtended(bytes: Buffer): number {
  return Number(bytes.readBigUInt64BE(2)) * 2 ** (bytes.readUInt16BE(0) - 16383 - 63);
}

function fitsWav({ channels, bits, rate }: PcmFormat): boolean {
  const blockAlign = (channels * bits) / 8;
  return BIT_DEPTHS.has(bits) && channels >= 1 && blockAlign <= 0xffff && rate >= 1 && rate * blockAlign <= 0xffff_ffff;
}

function readFormat(common: Buffer | undefined): PcmFormat | null {
  if (!common || common.length < 18) return null;
  const format = {
    channels: common.readInt16BE(0),
    frames: common.readUInt32BE(2),
    bits: common.readInt16BE(6),
    rate: Math.round(readExtended(common.subarray(8, 18))),
  };
  return fitsWav(format) ? format : null;
}

function readSamples(soundData: Buffer | undefined, length: number): Buffer | null {
  if (!soundData || soundData.length < 8) return null;
  const start = 8 + soundData.readUInt32BE(0);
  return start + length <= soundData.length ? soundData.subarray(start, start + length) : null;
}

// AIFF samples are big-endian and signed; WAV wants little-endian, and unsigned when 8-bit.
function toWavSamples(samples: Buffer, width: number): Buffer {
  const data = Buffer.from(samples);
  if (width === 1) {
    for (let at = 0; at < data.length; at += 1) data[at] ^= 0x80;
  } else {
    for (let at = 0; at < data.length; at += width) data.subarray(at, at + width).reverse();
  }
  return data;
}

function wavFile({ channels, bits, rate }: PcmFormat, data: Buffer): Buffer {
  const blockAlign = (channels * bits) / 8;
  const padding = data.length % 2;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + data.length + padding, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * blockAlign, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bits, 34);
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data, Buffer.alloc(padding)]);
}

/** Uncompressed AIFF as a PCM WAV, or null when the bytes are not one. */
export function aiffToWav(bytes: Buffer): Buffer | null {
  const chunks = readChunks(bytes);
  const format = readFormat(chunks?.get("COMM"));
  if (!format) return null;
  const width = format.bits / 8;
  const samples = readSamples(chunks?.get("SSND"), format.frames * format.channels * width);
  return samples && wavFile(format, toWavSamples(samples, width));
}
