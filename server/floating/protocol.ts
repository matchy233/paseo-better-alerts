import { StringDecoder } from "node:string_decoder";
import { z } from "zod";
import type { FloatingTheme } from "../../shared/alerts";
import { CaptureTokenSchema, WindowHandleSchema, type CaptureToken, type WindowHandle } from "../../shared/ids";
import type { FloatingCorner } from "../../shared/settings";

export interface HelperCard {
  key: string;
  activate: WindowHandle;
  glyph: string;
  badge: string;
  title: string;
  body: string;
  hostLabel: string;
  colors: FloatingTheme;
  corner: FloatingCorner;
  fontFamily: string;
  durationMs: number;
  maxCards: number;
}

export type HelperCommand =
  | { type: "capture"; token: CaptureToken }
  | ({ type: "show" } & HelperCard)
  | { type: "dismiss"; key: string }
  | { type: "shutdown" };

const EventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ready") }),
  z.object({ type: z.literal("captured"), token: CaptureTokenSchema, hwnd: WindowHandleSchema.nullable() }),
  z.object({ type: z.literal("shown"), key: z.string() }),
  z.object({ type: z.literal("failed"), key: z.string(), message: z.string() }),
  z.object({ type: z.literal("clicked"), key: z.string(), activated: z.boolean() }),
  z.object({ type: z.literal("dismissed"), key: z.string(), reason: z.string() }),
]);

export type HelperEvent = z.infer<typeof EventSchema>;

export function encodeCommand(command: HelperCommand): string {
  return JSON.stringify(command) + "\n";
}

function parseEvent(line: string): HelperEvent | undefined {
  try {
    return EventSchema.safeParse(JSON.parse(line)).data;
  } catch {
    return undefined;
  }
}

export function createLineDecoder(onEvent: (event: HelperEvent) => void): (chunk: Buffer) => void {
  const utf8 = new StringDecoder("utf8");
  let pending = "";
  return (chunk) => {
    const lines = (pending + utf8.write(chunk)).split("\n");
    pending = lines.pop() ?? "";
    for (const line of lines) {
      const event = parseEvent(line);
      if (event) onEvent(event);
    }
  };
}

export function toWpfColor(css: string): string | null {
  return css.length === 7 && /^#[0-9a-f]{6}$/i.test(css) ? "#FF" + css.slice(1) : null;
}

const CSS_GENERIC_FONTS = new Set([
  "system-ui", "-apple-system", "blinkmacsystemfont",
  "ui-sans-serif", "ui-serif", "ui-monospace", "ui-rounded",
  "sans-serif", "serif", "monospace", "cursive", "fantasy",
  "emoji", "math", "fangsong", "inherit", "initial", "unset",
]);

function cleanFontEntry(raw: string): string | null {
  let name = raw.trim();
  if ((name.startsWith('"') && name.endsWith('"')) || (name.startsWith("'") && name.endsWith("'"))) {
    name = name.slice(1, -1).trim();
  }
  if (!name || /["'#\u0000-\u001f\u007f]/.test(name)) return null;
  return CSS_GENERIC_FONTS.has(name.toLowerCase()) ? null : name;
}

export function toWpfFontFamily(css: string): string {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const part of css.split(",")) {
    const name = cleanFontEntry(part);
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(name);
  }
  return names.join(", ");
}
