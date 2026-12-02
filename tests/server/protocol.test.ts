import { expect, it, vi } from "vitest";
import { createLineDecoder, encodeCommand, toWpfColor, toWpfFontFamily } from "../../server/floating/protocol";
import { captureToken } from "../ids";

it("frames a command with embedded newlines and Unicode", () => {
  const command = { type: "capture", token: captureToken("窗口-token\n✓") } as const;
  const line = encodeCommand(command);
  expect(line.split("\n")).toEqual([JSON.stringify(command), ""]);
});

it("handles byte boundaries, consecutive events, and noise", () => {
  const push = vi.fn();
  const decode = createLineDecoder(push);
  const failed = { type: "failed", key: "a", message: "窗口" };
  for (const byte of Buffer.from(JSON.stringify(failed))) decode(Buffer.from([byte]));
  expect(push).not.toHaveBeenCalled();
  decode(Buffer.from('\nwarning\nnull\n{"type":"unknown"}\n{"type":"shown"}\n{"type":"ready"}\n{"type":"shown","key":"b"}\n'));
  expect(push.mock.calls).toEqual([[failed], [{ type: "ready" }], [{ type: "shown", key: "b" }]]);
});

it("converts six-digit CSS colors to opaque WPF colors", () => {
  expect(toWpfColor("#aBc123")).toBe("#FFaBc123");
  for (const invalid of ["abc123", "#abc", "#abcdefgh", "#11xx11", "#abcdef\n", "rgba(0,0,0,1)"]) {
    expect(toWpfColor(invalid)).toBeNull();
  }
});

it("sanitizes CSS font lists into WPF family names", () => {
  expect(toWpfFontFamily("")).toBe("");
  expect(toWpfFontFamily("system-ui, -apple-system, BlinkMacSystemFont, sans-serif")).toBe("");
  expect(toWpfFontFamily('"Inter", -apple-system, "Segoe UI", \'Microsoft YaHei UI\', sans-serif')).toBe(
    "Inter, Segoe UI, Microsoft YaHei UI",
  );
  expect(toWpfFontFamily('Segoe UI, "Segoe UI", segoe ui, Sarasa UI SC')).toBe("Segoe UI, Sarasa UI SC");
  expect(toWpfFontFamily('bad#uri, "unterminated, \'unterminated, bad\nline, Noto Sans SC')).toBe("Noto Sans SC");
  expect(toWpfFontFamily('"Foo\'s Font", "Noto Sans, CJK", inherit, revert, revert-layer, M PLUS 1p, M+ 1p, 0xProto, MyFont (Regular)')).toBe(
    "Foo's Font, M PLUS 1p, M+ 1p, 0xProto, MyFont (Regular)",
  );
});
