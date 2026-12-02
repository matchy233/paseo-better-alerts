import { describe, expect, it } from "vitest";
import {
  CSS_GENERIC_FONTS,
  formatCssFontStack,
  formatWpfFontStack,
  parseFontStack,
  toCssFontFamily,
  toWpfFontFamily,
} from "../../shared/font";

describe("font stack parsing and serialization", () => {
  it("parses quote-aware stacks, handles unclosed quotes and commas, and deduplicates case-insensitively", () => {
    expect(parseFontStack([null, undefined, "", "  , , "])).toEqual([]);
    expect(
      parseFontStack([
        '  "Foo\'s Font" , "Noto Sans, CJK", \'Say "Hi"\', "Escaped \\"Quote\\"", "Back\\\\Slash"  ',
        "foo's font, Segoe UI,,",
      ]),
    ).toEqual([
      { kind: "family", name: "Foo's Font" },
      { kind: "family", name: "Noto Sans, CJK" },
      { kind: "family", name: 'Say "Hi"' },
      { kind: "family", name: 'Escaped "Quote"' },
      { kind: "family", name: "Back\\Slash" },
      { kind: "family", name: "Segoe UI" },
    ]);
  });

  it("drops unclosed quotes, trailing garbage after quotes, unmatched quotes, control chars, and CSS-wide keywords", () => {
    expect(
      parseFontStack([
        '"Inter, Segoe UI',
        "'unterminated, M PLUS 1p",
        '"Trailing\\',
        '"Quoted" Extra, M+ 1p',
        'Stray"Quote, Unclosed\', \'',
        "bad\nline, bad\x7fchar, 0xProto",
        "inherit, INITIAL, Unset, revert, REVERT-LAYER, MyFont (Regular)",
        '"" , "   "',
      ]),
    ).toEqual([
      { kind: "family", name: "Segoe UI" },
      { kind: "family", name: "M PLUS 1p" },
      { kind: "family", name: "M+ 1p" },
      { kind: "family", name: "0xProto" },
      { kind: "family", name: "MyFont (Regular)" },
    ]);
  });

  it("recognizes all CSS generic keywords case-insensitively and preserves canonical casing in CSS", () => {
    const stack = parseFontStack(["BLINKMACSYSTEMFONT, System-UI, ui-sans-serif, fangsong, Inter"]);
    expect(stack).toEqual([
      { kind: "generic", name: "BlinkMacSystemFont" },
      { kind: "generic", name: "system-ui" },
      { kind: "generic", name: "ui-sans-serif" },
      { kind: "generic", name: "fangsong" },
      { kind: "family", name: "Inter" },
    ]);
    expect(formatCssFontStack(stack)).toBe('BlinkMacSystemFont, system-ui, ui-sans-serif, fangsong, "Inter"');
    expect(toCssFontFamily([CSS_GENERIC_FONTS.join(", ")])).toBe(CSS_GENERIC_FONTS.join(", "));
  });

  it("quotes and escapes non-generic CSS families and appends fallbacks without duplicating", () => {
    const fallback = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    expect(toCssFontFamily(["M PLUS 1p, M+ 1p, 0xProto, MyFont (Regular)", fallback])).toBe(
      '"M PLUS 1p", "M+ 1p", "0xProto", "MyFont (Regular)", system-ui, -apple-system, "Segoe UI", "Roboto", sans-serif',
    );
    expect(toCssFontFamily(['"Foo\'s Font", "Noto Sans, CJK", Segoe UI,', fallback])).toBe(
      '"Foo\'s Font", "Noto Sans, CJK", "Segoe UI", system-ui, -apple-system, "Roboto", sans-serif',
    );
    expect(toCssFontFamily(['"A\\"B\\\\C"', null])).toBe('"A\\"B\\\\C"');
  });

  it("filters CSS generics and WPF-unsafe chars while keeping apostrophes in WPF output", () => {
    const entries = parseFontStack([
      '"Foo\'s Font", "Noto Sans, CJK", bad#uri, "Say \\"Hi\\"", "Back\\\\Slash", system-ui, Segoe UI, M PLUS 1p',
    ]);
    expect(formatWpfFontStack(entries)).toBe("Foo's Font, Segoe UI, M PLUS 1p");
    expect(toWpfFontFamily("Foo's Font, inherit, sans-serif")).toBe("Foo's Font");
  });
});
