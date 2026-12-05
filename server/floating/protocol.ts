import { StringDecoder } from "node:string_decoder";
import { z } from "zod";
import type { FloatingTheme } from "../../shared/alerts";
import { CaptureTokenSchema, WindowHandleSchema, type CaptureToken, type WindowHandle } from "../../shared/ids";
import type { AlertKind, FloatingCorner } from "../../shared/settings";

export interface HelperCard {
  key: string;
  activate: WindowHandle;
  kind: AlertKind;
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

export function toHexColor(css: string): string | null {
  return css.length === 7 && /^#[0-9a-f]{6}$/i.test(css) ? css : null;
}

export function toWpfColor(css: string): string | null {
  const hex = toHexColor(css);
  return hex && "#FF" + hex.slice(1);
}

export { toWpfFontFamily } from "../../shared/font";
