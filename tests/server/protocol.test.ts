import { expect, it, vi } from "vitest";
import { createLineDecoder, encodeCommand, toWpfColor } from "../../server/floating/protocol";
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
