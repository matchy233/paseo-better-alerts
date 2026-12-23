import type { AlertKind } from "../../shared/settings";

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export function encodeBase64(bytes: Uint8Array): string {
  let result = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const first = bytes[i];
    const second = bytes[i + 1] ?? 0;
    const third = bytes[i + 2] ?? 0;
    result += BASE64[first >> 2];
    result += BASE64[((first & 3) << 4) | (second >> 4)];
    result += i + 1 < bytes.length ? BASE64[((second & 15) << 2) | (third >> 6)] : "=";
    result += i + 2 < bytes.length ? BASE64[third & 63] : "=";
  }
  return result;
}

export const CHIME_SAMPLE_RATE = 22050;
const CHIMES: Record<AlertKind, { frequencies: readonly number[]; noteSeconds: number }> = {
  completion: { frequencies: [659.255, 880], noteSeconds: 0.18 },
  needsInput: { frequencies: [587.33, 783.991, 587.33], noteSeconds: 0.14 },
  question: { frequencies: [523.251, 659.255], noteSeconds: 0.15 },
  planReady: { frequencies: [523.251, 659.255, 783.991, 1046.502], noteSeconds: 0.10 },
  error: { frequencies: [329.628, 261.626], noteSeconds: 0.20 },
  terminalNeedsInput: { frequencies: [698.456, 698.456], noteSeconds: 0.16 },
  terminalFinished: { frequencies: [523.251, 659.255, 783.991], noteSeconds: 0.12 },
};
const WAV_HEADER_BYTES = 44;
const SAMPLE_BYTES = 2;

function writeTag(view: DataView, offset: number, tag: string): void {
  for (let i = 0; i < tag.length; i++) view.setUint8(offset + i, tag.charCodeAt(i));
}

function writeHeader(view: DataView, dataBytes: number): void {
  writeTag(view, 0, "RIFF");
  view.setUint32(4, WAV_HEADER_BYTES - 8 + dataBytes, true);
  writeTag(view, 8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, CHIME_SAMPLE_RATE, true);
  view.setUint32(28, CHIME_SAMPLE_RATE * SAMPLE_BYTES, true);
  view.setUint16(32, SAMPLE_BYTES, true);
  view.setUint16(34, SAMPLE_BYTES * 8, true);
  writeTag(view, 36, "data");
  view.setUint32(40, dataBytes, true);
}

export function synthesizeChime(kind: AlertKind): Uint8Array {
  const { frequencies, noteSeconds } = CHIMES[kind];
  const samplesPerNote = Math.round(noteSeconds * CHIME_SAMPLE_RATE);
  const dataBytes = frequencies.length * samplesPerNote * SAMPLE_BYTES;
  const bytes = new Uint8Array(WAV_HEADER_BYTES + dataBytes);
  const view = new DataView(bytes.buffer);
  writeHeader(view, dataBytes);

  let offset = WAV_HEADER_BYTES;
  for (const hz of frequencies) {
    for (let i = 0; i < samplesPerNote; i++) {
      const seconds = i / CHIME_SAMPLE_RATE;
      const attack = Math.min(1, seconds / 0.008);
      const decay = Math.exp(-6 * seconds / noteSeconds);
      const sample = Math.sin(2 * Math.PI * hz * seconds) * attack * decay;
      view.setInt16(offset, Math.round(32767 * 0.35 * sample), true);
      offset += SAMPLE_BYTES;
    }
  }
  return bytes;
}

export function chimeBase64(kind: AlertKind): string {
  return encodeBase64(synthesizeChime(kind));
}
