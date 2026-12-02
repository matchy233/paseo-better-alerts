export const CSS_GENERIC_FONTS = [
  "system-ui",
  "-apple-system",
  "BlinkMacSystemFont",
  "ui-sans-serif",
  "ui-serif",
  "ui-monospace",
  "ui-rounded",
  "sans-serif",
  "serif",
  "monospace",
  "cursive",
  "fantasy",
  "emoji",
  "math",
  "fangsong",
] as const;

export type CssGenericFont = (typeof CSS_GENERIC_FONTS)[number];

export type FontEntry =
  | { kind: "generic"; name: CssGenericFont }
  | { kind: "family"; name: string };

const GENERIC_BY_LOWER = new Map<string, CssGenericFont>(
  CSS_GENERIC_FONTS.map((name) => [name.toLowerCase(), name]),
);

const CSS_WIDE_KEYWORDS = new Set([
  "inherit",
  "initial",
  "unset",
  "revert",
  "revert-layer",
]);

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const WPF_UNSAFE_CHARS = /[#,\\"\u0000-\u001f\u007f]/;

function nextComma(text: string, from: number): number {
  const index = text.indexOf(",", from);
  return index === -1 ? text.length : index;
}

function skipSpaces(text: string, from: number): number {
  let i = from;
  while (i < text.length && (text[i] === " " || text[i] === "\t")) i += 1;
  return i;
}

function unescapeQuoted(raw: string, start: number, quote: string): { value: string; closeIndex: number } | null {
  let value = "";
  for (let i = start; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch === "\\") {
      if (i + 1 >= raw.length) return null;
      value += raw[i + 1];
      i += 1;
      continue;
    }
    if (ch === quote) return { value, closeIndex: i };
    value += ch;
  }
  return null;
}

function readQuotedSegment(text: string, start: number): { name: string | null; nextIndex: number } {
  const parsed = unescapeQuoted(text, start + 1, text[start]);
  if (!parsed) return { name: null, nextIndex: nextComma(text, start) };
  const after = skipSpaces(text, parsed.closeIndex + 1);
  if (after < text.length && text[after] !== ",") {
    return { name: null, nextIndex: nextComma(text, after) };
  }
  return { name: parsed.value.trim(), nextIndex: after };
}

function readUnquotedSegment(text: string, start: number): { name: string | null; nextIndex: number } {
  const comma = nextComma(text, start);
  const name = text.slice(start, comma).trim();
  const invalid = !name || name.includes('"') || name.startsWith("'") || name.endsWith("'");
  return { name: invalid ? null : name, nextIndex: comma };
}

function toFontEntry(rawName: string): FontEntry | null {
  const name = rawName.trim();
  if (!name || CONTROL_CHARS.test(name)) return null;
  const lower = name.toLowerCase();
  if (CSS_WIDE_KEYWORDS.has(lower)) return null;
  const generic = GENERIC_BY_LOWER.get(lower);
  return generic ? { kind: "generic", name: generic } : { kind: "family", name };
}

function parseRawEntries(raw: string): FontEntry[] {
  const entries: FontEntry[] = [];
  let i = 0;
  while (i < raw.length) {
    i = skipSpaces(raw, i);
    if (i >= raw.length) break;
    if (raw[i] === ",") {
      i += 1;
      continue;
    }
    const segment = raw[i] === '"' || raw[i] === "'" ? readQuotedSegment(raw, i) : readUnquotedSegment(raw, i);
    i = segment.nextIndex;
    const entry = segment.name ? toFontEntry(segment.name) : null;
    if (entry) entries.push(entry);
  }
  return entries;
}

export function parseFontStack(sources: readonly (string | null | undefined)[]): FontEntry[] {
  const seen = new Set<string>();
  const stack: FontEntry[] = [];
  for (const source of sources) {
    if (!source) continue;
    for (const entry of parseRawEntries(source)) {
      const key = entry.name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      stack.push(entry);
    }
  }
  return stack;
}

export function formatCssFontStack(entries: readonly FontEntry[]): string {
  return entries
    .map((entry) =>
      entry.kind === "generic" ? entry.name : `"${entry.name.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`,
    )
    .join(", ");
}

export function formatWpfFontStack(entries: readonly FontEntry[]): string {
  const names: string[] = [];
  for (const entry of entries) {
    if (entry.kind === "family" && !WPF_UNSAFE_CHARS.test(entry.name)) names.push(entry.name);
  }
  return names.join(", ");
}

export function toCssFontFamily(sources: readonly (string | null | undefined)[]): string {
  return formatCssFontStack(parseFontStack(sources));
}

export function toWpfFontFamily(input: string): string {
  return formatWpfFontStack(parseFontStack([input]));
}
