import type { SoundMimeType } from "../shared/contracts";

const SAMPLE_RATE = 22050;
const WAVE_FORMAT_PCM = 1;
const WAVE_FORMAT_IEEE_FLOAT = 3;
const WAVE_FORMAT_EXTENSIBLE = 0xfffe;
const BITRATES_V1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const BITRATES_V2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const MP3_SAMPLE_RATES = [44100, 48000, 32000];

type Wave = "sine" | "triangle" | "square";

interface ClassicNote {
  at: number;
  freq: number;
  to?: number;
  dur: number;
  gain?: number;
  wave?: Wave;
  attack?: number;
  decay?: number;
  partials?: readonly [number, number, number][];
}

export interface ClassicSound {
  id: string;
  label: string;
  category: string;
  notes: readonly ClassicNote[];
}

const BELL: readonly [number, number, number][] = [
  [2.0, 0.35, 0.6],
  [2.76, 0.25, 0.45],
  [5.4, 0.12, 0.25],
];
const MARIMBA: readonly [number, number, number][] = [
  [4.0, 0.3, 0.2],
  [9.2, 0.08, 0.1],
];

// Classic synthesized sound definitions derived from BenKlingner/notification-sounds (client/synth.ts).
// Copyright (c) 2026 Ben Klingner (MIT License, see LICENSE).
export const CLASSIC_SOUNDS: readonly ClassicSound[] = [
  {
    id: "chime",
    label: "Chime",
    category: "Chimes",
    notes: [
      { at: 0, freq: 1046.5, dur: 0.6, gain: 0.5, decay: 0.22, partials: BELL },
      { at: 0.13, freq: 1568, dur: 0.9, gain: 0.45, decay: 0.3, partials: BELL },
    ],
  },
  {
    id: "ding",
    label: "Ding",
    category: "Chimes",
    notes: [{ at: 0, freq: 880, dur: 1.2, gain: 0.55, decay: 0.4, partials: BELL }],
  },
  {
    id: "bell",
    label: "Bell",
    category: "Chimes",
    notes: [
      {
        at: 0,
        freq: 659.3,
        dur: 1.6,
        gain: 0.5,
        decay: 0.55,
        partials: [
          [2.0, 0.5, 0.7],
          [3.01, 0.3, 0.5],
          [4.17, 0.2, 0.4],
          [5.43, 0.12, 0.3],
        ],
      },
    ],
  },
  {
    id: "marimba",
    label: "Marimba",
    category: "Chimes",
    notes: [
      { at: 0, freq: 880, dur: 0.45, gain: 0.55, decay: 0.12, partials: MARIMBA },
      { at: 0.1, freq: 1108.7, dur: 0.45, gain: 0.5, decay: 0.12, partials: MARIMBA },
      { at: 0.2, freq: 1318.5, dur: 0.6, gain: 0.5, decay: 0.16, partials: MARIMBA },
    ],
  },
  {
    id: "success",
    label: "Success",
    category: "Positive",
    notes: [
      { at: 0, freq: 523.3, dur: 0.25, gain: 0.4, wave: "triangle", decay: 0.1 },
      { at: 0.07, freq: 659.3, dur: 0.25, gain: 0.4, wave: "triangle", decay: 0.1 },
      { at: 0.14, freq: 784, dur: 0.25, gain: 0.4, wave: "triangle", decay: 0.1 },
      { at: 0.21, freq: 1046.5, dur: 0.6, gain: 0.45, wave: "triangle", decay: 0.2 },
    ],
  },
  {
    id: "rise",
    label: "Rise",
    category: "Positive",
    notes: [
      { at: 0, freq: 523.3, dur: 0.35, gain: 0.45, decay: 0.12 },
      { at: 0.11, freq: 659.3, dur: 0.35, gain: 0.45, decay: 0.12 },
      { at: 0.22, freq: 784, dur: 0.5, gain: 0.45, decay: 0.18 },
    ],
  },
  {
    id: "fall",
    label: "Fall",
    category: "Negative",
    notes: [
      { at: 0, freq: 784, dur: 0.35, gain: 0.45, decay: 0.12 },
      { at: 0.11, freq: 659.3, dur: 0.35, gain: 0.45, decay: 0.12 },
      { at: 0.22, freq: 523.3, dur: 0.5, gain: 0.45, decay: 0.18 },
    ],
  },
  {
    id: "bubble",
    label: "Bubble",
    category: "Positive",
    notes: [
      { at: 0, freq: 380, to: 900, dur: 0.09, gain: 0.5, attack: 0.004, decay: 0.05 },
      { at: 0.11, freq: 480, to: 1150, dur: 0.11, gain: 0.5, attack: 0.004, decay: 0.06 },
    ],
  },
  {
    id: "pop",
    label: "Pop",
    category: "Attention",
    notes: [{ at: 0, freq: 900, to: 260, dur: 0.08, gain: 0.6, attack: 0.002, decay: 0.03 }],
  },
  {
    id: "knock",
    label: "Knock",
    category: "Attention",
    notes: [
      { at: 0, freq: 210, to: 150, dur: 0.12, gain: 0.8, wave: "triangle", attack: 0.002, decay: 0.035 },
      { at: 0.16, freq: 210, to: 150, dur: 0.12, gain: 0.8, wave: "triangle", attack: 0.002, decay: 0.035 },
    ],
  },
  {
    id: "alert",
    label: "Alert",
    category: "Attention",
    notes: [
      { at: 0, freq: 1000, dur: 0.09, gain: 0.45, wave: "square", attack: 0.003, decay: 0.2 },
      { at: 0.14, freq: 1000, dur: 0.09, gain: 0.45, wave: "square", attack: 0.003, decay: 0.2 },
      { at: 0.28, freq: 1000, dur: 0.09, gain: 0.45, wave: "square", attack: 0.003, decay: 0.2 },
    ],
  },
  {
    id: "error",
    label: "Error",
    category: "Negative",
    notes: [
      { at: 0, freq: 440, dur: 0.22, gain: 0.4, wave: "triangle", decay: 0.15 },
      { at: 0.2, freq: 311.1, dur: 0.4, gain: 0.45, wave: "triangle", decay: 0.2 },
    ],
  },
  {
    id: "soft",
    label: "Soft",
    category: "Chimes",
    notes: [{ at: 0, freq: 587.3, dur: 0.9, gain: 0.45, attack: 0.06, decay: 0.3, partials: [[2, 0.15, 0.6]] }],
  },
];

export function volumeToGain(volume: number): number {
  const clamped = Math.min(100, Math.max(0, volume)) / 100;
  return clamped * clamped;
}

function isWavBytes(bytes: Buffer): boolean {
  return bytes.length >= 12 && bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WAVE";
}

function isMp3Bytes(bytes: Buffer): boolean {
  return (
    bytes.length >= 3 &&
    (bytes.toString("latin1", 0, 3) === "ID3" || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0))
  );
}

const MIME_VALIDATORS: ReadonlyMap<string, { mimeType: SoundMimeType; valid(bytes: Buffer): boolean }> = new Map<
  string,
  { mimeType: SoundMimeType; valid(bytes: Buffer): boolean }
>([
  [".wav", { mimeType: "audio/wav", valid: isWavBytes }],
  [".mp3", { mimeType: "audio/mpeg", valid: isMp3Bytes }],
  [".ogg", { mimeType: "audio/ogg", valid: (bytes) => bytes.length >= 4 && bytes.toString("latin1", 0, 4) === "OggS" }],
  [".flac", { mimeType: "audio/flac", valid: (bytes) => bytes.length >= 4 && bytes.toString("latin1", 0, 4) === "fLaC" }],
  [".m4a", { mimeType: "audio/mp4", valid: (bytes) => bytes.length >= 8 && bytes.toString("latin1", 4, 8) === "ftyp" }],
  [
    ".aac",
    {
      mimeType: "audio/aac",
      valid: (bytes) =>
        bytes.length >= 3 &&
        (bytes.toString("latin1", 0, 3) === "ID3" || (bytes[0] === 0xff && (bytes[1] & 0xf6) === 0xf0)),
    },
  ],
]);

export function detectNotificationAudioMime(ext: string, bytes: Buffer): SoundMimeType | null {
  const entry = MIME_VALIDATORS.get(ext.toLowerCase());
  return entry && entry.valid(bytes) ? entry.mimeType : null;
}

export function isSupportedNotificationAudioExt(ext: string): boolean {
  return MIME_VALIDATORS.has(ext.toLowerCase());
}

interface WavChunkInfo {
  format: number;
  bitsPerSample: number;
  dataStart: number;
  dataEnd: number;
}

function parseWavChunks(input: Buffer): WavChunkInfo | null {
  if (!isWavBytes(input)) return null;
  let format = 0;
  let bitsPerSample = 0;
  for (let offset = 12; offset + 8 <= input.length; ) {
    const id = input.toString("ascii", offset, offset + 4);
    const size = input.readUInt32LE(offset + 4);
    const body = offset + 8;
    if (id === "fmt " && body + 16 <= input.length) {
      format = input.readUInt16LE(body);
      bitsPerSample = input.readUInt16LE(body + 14);
      if (format === WAVE_FORMAT_EXTENSIBLE && size >= 26 && body + 26 <= input.length) {
        format = input.readUInt16LE(body + 24);
      }
    } else if (id === "data") {
      return { format, bitsPerSample, dataStart: body, dataEnd: Math.min(input.length, body + size) };
    }
    offset = body + size + (size % 2);
  }
  return null;
}

const clampInt = (value: number, min: number, max: number) => Math.max(min, Math.min(max, Math.round(value)));

function scaleWavSamples(out: Buffer, info: WavChunkInfo, gain: number): boolean {
  const { format, bitsPerSample, dataStart, dataEnd } = info;
  if (format === WAVE_FORMAT_IEEE_FLOAT && bitsPerSample === 32) {
    for (let i = dataStart; i + 4 <= dataEnd; i += 4) out.writeFloatLE(out.readFloatLE(i) * gain, i);
    return true;
  }
  if (format !== WAVE_FORMAT_PCM) return false;
  if (bitsPerSample === 8) {
    for (let i = dataStart; i < dataEnd; i++) out[i] = clampInt((out[i] - 128) * gain + 128, 0, 255);
    return true;
  }
  if (bitsPerSample === 16) {
    for (let i = dataStart; i + 2 <= dataEnd; i += 2) {
      out.writeInt16LE(clampInt(out.readInt16LE(i) * gain, -32768, 32767), i);
    }
    return true;
  }
  if (bitsPerSample === 24) {
    for (let i = dataStart; i + 3 <= dataEnd; i += 3) {
      out.writeIntLE(clampInt(out.readIntLE(i, 3) * gain, -8388608, 8388607), i, 3);
    }
    return true;
  }
  if (bitsPerSample === 32) {
    for (let i = dataStart; i + 4 <= dataEnd; i += 4) {
      out.writeInt32LE(clampInt(out.readInt32LE(i) * gain, -2147483648, 2147483647), i);
    }
    return true;
  }
  return false;
}

export function scaleWav(input: Buffer, gain: number): Buffer {
  if (gain >= 0.999) return input;
  const info = parseWavChunks(input);
  if (!info) return input;
  const out = Buffer.from(input);
  return scaleWavSamples(out, info, gain) ? out : input;
}

interface Mp3FrameInfo {
  length: number;
  mpeg1: boolean;
  mono: boolean;
  crc: boolean;
}

function parseMp3Header(buf: Buffer, at: number): Mp3FrameInfo | null {
  if (at + 4 > buf.length || buf[at] !== 0xff || (buf[at + 1] & 0xe0) !== 0xe0) return null;
  const version = (buf[at + 1] >> 3) & 3;
  const layer = (buf[at + 1] >> 1) & 3;
  const bitrateIndex = buf[at + 2] >> 4;
  const rateIndex = (buf[at + 2] >> 2) & 3;
  if (version === 1 || layer !== 1 || bitrateIndex === 0 || bitrateIndex === 15 || rateIndex === 3) return null;
  const mpeg1 = version === 3;
  const sampleRate = MP3_SAMPLE_RATES[rateIndex] / (mpeg1 ? 1 : version === 2 ? 2 : 4);
  const bitrate = (mpeg1 ? BITRATES_V1 : BITRATES_V2)[bitrateIndex] * 1000;
  const padding = (buf[at + 2] >> 1) & 1;
  return {
    length: Math.floor(((mpeg1 ? 144 : 72) * bitrate) / sampleRate) + padding,
    mpeg1,
    mono: buf[at + 3] >> 6 === 3,
    crc: (buf[at + 1] & 1) === 0,
  };
}

function readBits(buf: Buffer, bitOffset: number, count: number): number {
  let value = 0;
  for (let i = 0; i < count; i++) {
    const bit = bitOffset + i;
    value = (value << 1) | ((buf[bit >> 3] >> (7 - (bit & 7))) & 1);
  }
  return value;
}

function writeBits(buf: Buffer, bitOffset: number, count: number, value: number): void {
  for (let i = 0; i < count; i++) {
    const bit = bitOffset + i;
    const mask = 1 << (7 - (bit & 7));
    if ((value >> (count - 1 - i)) & 1) buf[bit >> 3] |= mask;
    else buf[bit >> 3] &= ~mask;
  }
}

function mp3AudioStart(buf: Buffer): number {
  if (buf.length >= 10 && buf.toString("latin1", 0, 3) === "ID3") {
    const size = ((buf[6] & 0x7f) << 21) | ((buf[7] & 0x7f) << 14) | ((buf[8] & 0x7f) << 7) | (buf[9] & 0x7f);
    return 10 + size + (buf[5] & 0x10 ? 10 : 0);
  }
  return 0;
}

function scaleMp3Frame(out: Buffer, at: number, frame: Mp3FrameInfo, steps: number): boolean {
  const channels = frame.mono ? 1 : 2;
  const granules = frame.mpeg1 ? 2 : 1;
  const sideInfo = (at + 4) * 8;
  const lead = frame.mpeg1 ? 9 + (frame.mono ? 5 : 3) + 4 * channels : 8 + (frame.mono ? 1 : 2);
  const blockBits = frame.mpeg1 ? 59 : 63;
  if (at + 4 + Math.ceil((lead + granules * channels * blockBits) / 8) > out.length) return false;
  let changed = false;
  for (let block = 0; block < granules * channels; block++) {
    const offset = sideInfo + lead + block * blockBits + 21;
    const current = readBits(out, offset, 8);
    const next = Math.max(0, current - steps);
    if (next !== current) {
      writeBits(out, offset, 8, next);
      changed = true;
    }
  }
  return changed;
}

export function scaleMp3(input: Buffer, gain: number): Buffer {
  if (gain >= 0.999) return input;
  const steps = gain <= 0 ? 255 : Math.round((-20 * Math.log10(gain)) / 1.5);
  if (steps <= 0) return input;
  const out = Buffer.from(input);
  let changed = false;
  let at = mp3AudioStart(out);
  while (at + 4 <= out.length) {
    const frame = parseMp3Header(out, at);
    if (!frame || frame.length < 4) {
      at++;
      continue;
    }
    if (frame.crc) return input;
    if (scaleMp3Frame(out, at, frame, steps)) changed = true;
    at += frame.length;
  }
  return changed ? out : input;
}

function oscillator(wave: Wave, phase: number): number {
  const frac = phase / (2 * Math.PI) - Math.floor(phase / (2 * Math.PI));
  if (wave === "triangle") return 1 - 4 * Math.abs(frac - 0.5);
  if (wave === "square") return frac < 0.5 ? 0.7 : -0.7;
  return Math.sin(phase);
}

function renderClassicNotes(notes: readonly ClassicNote[], gain: number): Buffer {
  const length = Math.max(...notes.map((note) => note.at + note.dur)) + 0.02;
  const samples = new Float32Array(Math.ceil(length * SAMPLE_RATE));
  for (const note of notes) {
    const start = Math.floor(note.at * SAMPLE_RATE);
    const count = Math.floor(note.dur * SAMPLE_RATE);
    const attack = note.attack ?? 0.008;
    const decay = note.decay ?? 0.2;
    const wave = note.wave ?? "sine";
    const voices: [number, number, number][] = [[1, 1, 1], ...(note.partials ?? [])];
    const phases = voices.map(() => 0);
    for (let i = 0; i < count; i++) {
      const t = i / SAMPLE_RATE;
      const freq = note.to === undefined ? note.freq : note.freq + ((note.to - note.freq) * i) / count;
      const tail = Math.min(1, (count - i) / (0.01 * SAMPLE_RATE));
      const rise = Math.min(1, t / attack);
      let value = 0;
      for (let v = 0; v < voices.length; v++) {
        const [ratio, level, decayScale] = voices[v];
        phases[v] += (2 * Math.PI * freq * ratio) / SAMPLE_RATE;
        value += oscillator(v === 0 ? wave : "sine", phases[v]) * level * rise * Math.exp(-t / (decay * decayScale)) * tail;
      }
      samples[start + i] += value * (note.gain ?? 0.5);
    }
  }
  const bytes = Buffer.alloc(44 + samples.length * 2);
  bytes.write("RIFF", 0, "ascii");
  bytes.writeUInt32LE(36 + samples.length * 2, 4);
  bytes.write("WAVEfmt ", 8, "ascii");
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(SAMPLE_RATE, 24);
  bytes.writeUInt32LE(SAMPLE_RATE * 2, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write("data", 36, "ascii");
  bytes.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++) {
    bytes.writeInt16LE(clampInt(samples[i] * gain * 32767, -32768, 32767), 44 + i * 2);
  }
  return bytes;
}

export function synthesizeClassicSound(id: string, volume: number): { base64: string; mimeType: "audio/wav" } | null {
  const sound = CLASSIC_SOUNDS.find((candidate) => candidate.id === id);
  if (!sound) return null;
  const bytes = renderClassicNotes(sound.notes, volumeToGain(volume));
  return { base64: bytes.toString("base64"), mimeType: "audio/wav" };
}
