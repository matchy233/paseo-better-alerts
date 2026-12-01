import { expect, it } from "vitest";
import { chimeBase64, CHIME_SAMPLE_RATE, encodeBase64, synthesizeChime } from "../../../client/runtime/chimes";
import { ALERT_KINDS } from "../../../shared/settings";

it.each(ALERT_KINDS)("synthesizes a deterministic, bounded PCM WAV for %s", (kind) => {
  const bytes = Buffer.from(synthesizeChime(kind));
  expect(bytes.toString("ascii", 0, 4)).toBe("RIFF");
  expect(bytes.readUInt32LE(4)).toBe(bytes.length - 8);
  expect(bytes.toString("ascii", 8, 16)).toBe("WAVEfmt ");
  expect(bytes.readUInt32LE(16)).toBe(16);
  expect(bytes.readUInt16LE(20)).toBe(1);
  expect(bytes.readUInt16LE(22)).toBe(1);
  expect(bytes.readUInt32LE(24)).toBe(CHIME_SAMPLE_RATE);
  expect(bytes.readUInt32LE(28)).toBe(CHIME_SAMPLE_RATE * 2);
  expect(bytes.readUInt16LE(32)).toBe(2);
  expect(bytes.readUInt16LE(34)).toBe(16);
  expect(bytes.toString("ascii", 36, 40)).toBe("data");
  expect(bytes.readUInt32LE(40)).toBe(bytes.length - 44);
  const seconds = (bytes.length - 44) / 2 / CHIME_SAMPLE_RATE;
  expect(seconds).toBeGreaterThanOrEqual(0.25);
  expect(seconds).toBeLessThanOrEqual(0.7);
  let peak = 0;
  for (let offset = 44; offset < bytes.length; offset += 2) peak = Math.max(peak, Math.abs(bytes.readInt16LE(offset)));
  expect(peak).toBeGreaterThan(0);
  expect(peak).toBeLessThanOrEqual(32767 * 0.35);
  expect(synthesizeChime(kind)).toEqual(new Uint8Array(bytes));
  expect(chimeBase64(kind)).toBe(bytes.toString("base64"));
});

it("uses a distinct chime for every event kind", () => {
  expect(new Set(ALERT_KINDS.map(chimeBase64)).size).toBe(ALERT_KINDS.length);
});

it("matches base64 for every padding case", () => {
  for (let length = 0; length <= 5; length++) {
    const bytes = Buffer.from([255, 31, 156, 234, 128].slice(0, length));
    expect(encodeBase64(bytes)).toBe(bytes.toString("base64"));
  }
});
