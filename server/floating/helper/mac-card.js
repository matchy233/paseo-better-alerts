ObjC.import("Cocoa");

const WIDTH = 340;
const RADIUS = 24;
const OUTSET = 9;
const PAD_X = 13;
const PAD_Y = 11;
const ICON = 32;
const LINE = 17;
const BODY_MAX = 34;
const MARGIN = 12;
const GAP = 10;
const SLIDE = 28;
const CLOSE = 20;
const EXIT_MS = 300;
const TICK_S = 0.05;
const PASEO_BUNDLE = "sh.paseo.desktop";

const TONES = {
  completion: "systemGreenColor",
  terminalFinished: "systemGreenColor",
  needsInput: "systemOrangeColor",
  question: "systemOrangeColor",
  planReady: "systemOrangeColor",
  terminalNeedsInput: "systemOrangeColor",
  error: "systemRedColor",
};

const cards = [];
let lastTick = Date.now();
let pendingBytes = $.NSMutableData.data;
const NEWLINE = $("\n").dataUsingEncoding($.NSUTF8StringEncoding);

function emit(event) {
  const line = $.NSString.alloc.initWithUTF8String(JSON.stringify(event) + "\n");
  $.NSFileHandle.fileHandleWithStandardOutput.writeData(line.dataUsingEncoding($.NSUTF8StringEncoding));
}

function hexColor(hex, alpha) {
  const digits = /^#([0-9a-f]{6}|[0-9a-f]{8})$/i.test(hex) ? hex.slice(-6) : "808080";
  const n = parseInt(digits, 16);
  return $.NSColor.colorWithSRGBRedGreenBlueAlpha(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, alpha === undefined ? 1 : alpha);
}

function toneColor(kind) {
  return $.NSColor[TONES[kind] || "systemGrayColor"];
}

function familyFont(families, size, bold) {
  const manager = $.NSFontManager.sharedFontManager;
  for (const raw of families) {
    const name = raw.trim().replace(/^["']|["']$/g, "");
    if (!name) continue;
    const font = manager.fontWithFamilyTraitsWeightSize(name, bold ? $.NSBoldFontMask : 0, bold ? 9 : 5, size);
    if (!font.isNil()) return font;
  }
  return $.NSFont.systemFontOfSizeWeight(size, bold ? $.NSFontWeightSemibold : $.NSFontWeightRegular);
}

function label(text, font, textColor, lines) {
  const field = $.NSTextField.labelWithString(text);
  field.font = font;
  field.textColor = textColor;
  field.maximumNumberOfLines = lines;
  field.lineBreakMode = lines > 1 ? $.NSLineBreakByWordWrapping : $.NSLineBreakByTruncatingTail;
  if (lines > 1) field.cell.truncatesLastVisibleLine = true;
  return field;
}

function fittedHeight(field, width) {
  field.preferredMaxLayoutWidth = width;
  return Math.ceil(field.cell.cellSizeForBounds($.NSMakeRect(0, 0, width, 1000)).height);
}

function imageView(rect, draw) {
  const image = $.NSImage.alloc.initWithSize($.NSMakeSize(rect.size.width, rect.size.height));
  image.lockFocus;
  draw(rect.size.width, rect.size.height);
  image.unlockFocus;
  const view = $.NSImageView.imageViewWithImage(image);
  view.imageScaling = $.NSImageScaleNone;
  view.frame = rect;
  return view;
}

function glyphCircle(rect, fill, text, size, textColor, stroke) {
  return imageView(rect, (d) => {
    const oval = $.NSBezierPath.bezierPathWithOvalInRect($.NSMakeRect(0.5, 0.5, d - 1, d - 1));
    fill.setFill;
    oval.fill;
    if (stroke) {
      stroke.setStroke;
      oval.lineWidth = 1;
      oval.stroke;
    }
    const attrs = $.NSDictionary.dictionaryWithObjectsForKeys(
      $([$.NSFont.systemFontOfSizeWeight(size, $.NSFontWeightBold), textColor]),
      $([$.NSFontAttributeName, $.NSForegroundColorAttributeName]));
    const str = $(text);
    const size2 = str.sizeWithAttributes(attrs);
    str.drawAtPointWithAttributes($.NSMakePoint((d - size2.width) / 2, (d - size2.height) / 2), attrs);
  });
}

function hoverRing(rect, stroke) {
  return imageView(rect, (w, h) => {
    stroke.setStroke;
    const path = $.NSBezierPath.bezierPathWithRoundedRectXRadiusYRadius($.NSMakeRect(0.5, 0.5, w - 1, h - 1), RADIUS - 0.5, RADIUS - 0.5);
    path.lineWidth = 1;
    path.stroke;
  });
}

function roundedMask(w, h) {
  const image = $.NSImage.alloc.initWithSize($.NSMakeSize(w, h));
  image.lockFocus;
  $.NSColor.blackColor.setFill;
  $.NSBezierPath.bezierPathWithRoundedRectXRadiusYRadius($.NSMakeRect(0, 0, w, h), RADIUS, RADIUS).fill;
  image.unlockFocus;
  return image;
}

function glassView(rect) {
  if ($.NSGlassEffectView.js !== undefined) {
    const glass = $.NSGlassEffectView.alloc.initWithFrame(rect);
    glass.cornerRadius = RADIUS;
    glass.contentView = $.NSView.alloc.initWithFrame($.NSMakeRect(0, 0, rect.size.width, rect.size.height));
    return glass;
  }
  const blur = $.NSVisualEffectView.alloc.initWithFrame(rect);
  blur.material = $.NSVisualEffectMaterialPopover;
  blur.blendingMode = $.NSVisualEffectBlendingModeBehindWindow;
  blur.state = $.NSVisualEffectStateActive;
  blur.maskImage = roundedMask(rect.size.width, rect.size.height);
  return blur;
}

function makePanel(width, height) {
  const panel = $.NSPanel.alloc.initWithContentRectStyleMaskBackingDefer(
    $.NSMakeRect(0, 0, width, height), $.NSWindowStyleMaskBorderless | $.NSWindowStyleMaskNonactivatingPanel, $.NSBackingStoreBuffered, false);
  panel.floatingPanel = true;
  panel.hidesOnDeactivate = false;
  panel.becomesKeyOnlyIfNeeded = true;
  panel.level = $.NSStatusWindowLevel;
  panel.collectionBehavior = $.NSWindowCollectionBehaviorCanJoinAllSpaces | $.NSWindowCollectionBehaviorStationary
    | $.NSWindowCollectionBehaviorIgnoresCycle | $.NSWindowCollectionBehaviorFullScreenAuxiliary;
  panel.opaque = false;
  panel.backgroundColor = $.NSColor.clearColor;
  panel.hasShadow = true;
  panel.alphaValue = 0;
  panel.releasedWhenClosed = false;
  return panel;
}

function buildCard(spec) {
  const families = (spec.fontFamily || "").split(",");
  const regular = familyFont(families, 13, false);
  const bold = familyFont(families, 13, true);
  const tone = toneColor(spec.kind);
  const textX = PAD_X + ICON + 12;
  const textW = WIDTH - textX - PAD_X;

  const when = label("now", familyFont(families, 12, false), $.NSColor.secondaryLabelColor, 1);
  const title = label(spec.title, bold, $.NSColor.labelColor, 1);
  const badge = label(spec.badge, bold, tone, 1);
  const host = label(spec.hostLabel ? " · " + spec.hostLabel : "", bold, $.NSColor.labelColor, 1);
  const body = label(spec.body || "", regular, $.NSColor.labelColor, 2);
  const bodyH = spec.body ? Math.min(fittedHeight(body, textW), BODY_MAX) : 0;
  const h = PAD_Y + LINE * 2 + bodyH + PAD_Y;
  const pw = WIDTH + OUTSET * 2;
  const ph = h + OUTSET * 2;

  const panel = makePanel(pw, ph);
  const root = $.NSView.alloc.initWithFrame($.NSMakeRect(0, 0, pw, ph));
  panel.contentView = root;
  const face = $.NSMakeRect(OUTSET, OUTSET, WIDTH, h);
  root.addSubview(glassView(face));

  const top = OUTSET + h - PAD_Y;
  const surface = hexColor(spec.colors.surface);
  const accent = hexColor(spec.colors.accent);
  root.addSubview(glyphCircle($.NSMakeRect(OUTSET + PAD_X, OUTSET + (h - ICON) / 2, ICON, ICON), accent, spec.glyph, 15, surface));

  const tx = OUTSET + textX;
  when.sizeToFit;
  const ww = when.frame.size.width;
  when.frame = $.NSMakeRect(OUTSET + WIDTH - PAD_X - ww, top - LINE, ww, LINE);
  title.frame = $.NSMakeRect(tx, top - LINE, textW - ww - 6, LINE);
  badge.sizeToFit;
  const bw = Math.min(badge.frame.size.width, textW);
  badge.frame = $.NSMakeRect(tx, top - LINE * 2, bw, LINE);
  host.frame = $.NSMakeRect(tx + bw - 5, top - LINE * 2, Math.max(0, textW - bw + 5), LINE);
  [when, title, badge, host].forEach((view) => root.addSubview(view));
  if (spec.body) {
    body.frame = $.NSMakeRect(tx, top - LINE * 2 - bodyH, textW, bodyH);
    root.addSubview(body);
  }

  const ring = hoverRing(face, tone);
  ring.alphaValue = 0;
  root.addSubview(ring);

  const closeFrame = { x: OUTSET - CLOSE / 2 + 3, y: OUTSET + h - CLOSE / 2 - 3, w: CLOSE, h: CLOSE };
  const close = glyphCircle($.NSMakeRect(closeFrame.x, closeFrame.y, CLOSE, CLOSE), $.NSColor.windowBackgroundColor, "✕", 9,
    $.NSColor.secondaryLabelColor, $.NSColor.separatorColor);
  close.alphaValue = 0;
  root.addSubview(close);

  const hit = $.BAHitView.alloc.initWithFrame($.NSMakeRect(0, 0, pw, ph));
  hit.identifier = spec.key;
  hit.addTrackingArea($.NSTrackingArea.alloc.initWithRectOptionsOwnerUserInfo(
    $.NSMakeRect(0, 0, pw, ph), $.NSTrackingMouseEnteredAndExited | $.NSTrackingActiveAlways | $.NSTrackingInVisibleRect, hit, $()));
  root.addSubview(hit);

  return {
    key: spec.key, panel, pw, ph, ring, close, closeFrame,
    faceFrame: { x: OUTSET, y: OUTSET, w: WIDTH, h },
    top: spec.corner === "top-right",
    remaining: Math.max(0, Number(spec.durationMs) || 0) / 1000,
    hovered: false, leaving: false, closeAt: 0, reason: "",
  };
}

function find(key) {
  return cards.find((card) => card.key === key && !card.leaving);
}

function inside(point, rect) {
  return point.x >= rect.x && point.x <= rect.x + rect.w && point.y >= rect.y && point.y <= rect.y + rect.h;
}

function hover(key, entered) {
  const card = find(key);
  if (!card) return;
  card.hovered = entered;
  card.ring.animator.alphaValue = entered ? 1 : 0;
  card.close.animator.alphaValue = entered ? 1 : 0;
}

function paseoRunning() {
  return Number($.NSRunningApplication.runningApplicationsWithBundleIdentifier(PASEO_BUNDLE).count) > 0;
}

function activatePaseo() {
  const apps = $.NSRunningApplication.runningApplicationsWithBundleIdentifier(PASEO_BUNDLE);
  for (let i = 0; i < apps.count; i++) {
    if (apps.objectAtIndex(i).activateWithOptions($.NSApplicationActivateAllWindows)) return true;
  }
  const url = $.NSWorkspace.sharedWorkspace.URLForApplicationWithBundleIdentifier(PASEO_BUNDLE);
  return !url.isNil() && $.NSWorkspace.sharedWorkspace.openURL(url);
}

function press(key, point) {
  const card = find(key);
  if (!card) return;
  if (inside(point, card.closeFrame)) {
    leave(card, "close");
  } else if (inside(point, card.faceFrame)) {
    emit({ type: "clicked", key, activated: !!activatePaseo() });
    leave(card, "click");
  }
}

function layout(fresh) {
  const area = $.NSScreen.mainScreen.visibleFrame;
  const x = area.origin.x + area.size.width - MARGIN - WIDTH - OUTSET;
  let fromTop = 0;
  let fromBottom = 0;
  for (const card of cards) {
    if (card.leaving) continue;
    const faceH = card.ph - OUTSET * 2;
    let y;
    if (card.top) {
      y = area.origin.y + area.size.height - MARGIN - fromTop - faceH - OUTSET;
      fromTop += faceH + GAP;
    } else {
      y = area.origin.y + MARGIN + fromBottom - OUTSET;
      fromBottom += faceH + GAP;
    }
    const rect = $.NSMakeRect(x, y, card.pw, card.ph);
    if (card === fresh) {
      card.panel.setFrameDisplay($.NSMakeRect(x + SLIDE, y, card.pw, card.ph), true);
      card.panel.orderFrontRegardless;
      card.panel.animator.alphaValue = 1;
    }
    card.panel.animator.setFrameDisplay(rect, true);
  }
}

function leave(card, reason) {
  if (card.leaving) return;
  card.leaving = true;
  card.reason = reason;
  card.closeAt = Date.now() + EXIT_MS;
  const frame = card.panel.frame;
  card.panel.animator.setFrameDisplay($.NSMakeRect(frame.origin.x + SLIDE, frame.origin.y, frame.size.width, frame.size.height), true);
  card.panel.animator.alphaValue = 0;
  layout(null);
}

function finish(card) {
  cards.splice(cards.indexOf(card), 1);
  card.panel.orderOut($());
  card.panel.close;
  emit({ type: "dismissed", key: card.key, reason: card.reason });
}

function show(spec) {
  const existing = find(spec.key);
  if (existing) leave(existing, "replaced");
  const card = buildCard(spec);
  cards.unshift(card);
  layout(card);
  emit({ type: "shown", key: spec.key });
  const live = cards.filter((c) => !c.leaving);
  const limit = Math.max(1, Number(spec.maxCards) || 1);
  for (const extra of live.slice(limit)) leave(extra, "evicted");
}

function shutdown() {
  for (const card of cards.slice()) {
    if (!card.leaving) card.reason = "shutdown";
    finish(card);
  }
  $.NSApplication.sharedApplication.terminate($());
}

function handle(command) {
  if (command.type === "capture") {
    emit({ type: "captured", token: command.token, hwnd: paseoRunning() ? "paseo-app" : null });
  }
  else if (command.type === "show") {
    if (!paseoRunning()) {
      emit({ type: "failed", key: command.key, message: "Paseo Desktop is not running" });
      return;
    }
    try {
      show(command);
    } catch (error) {
      emit({ type: "failed", key: command.key, message: String(error) });
    }
  } else if (command.type === "dismiss") {
    const card = find(command.key);
    if (card) leave(card, "command");
  } else if (command.type === "shutdown") shutdown();
}

// A read can end inside a multi-byte character, so bytes are kept until a full line has arrived.
function receive(data) {
  pendingBytes.appendData(data);
  const end = pendingBytes.rangeOfDataOptionsRange(NEWLINE, $.NSDataSearchBackwards, $.NSMakeRange(0, pendingBytes.length));
  if (Number(end.location) >= Number(pendingBytes.length)) return;
  const split = Number(end.location) + 1;
  const complete = pendingBytes.subdataWithRange($.NSMakeRange(0, split));
  pendingBytes = $.NSMutableData.dataWithData(
    pendingBytes.subdataWithRange($.NSMakeRange(split, Number(pendingBytes.length) - split)),
  );
  const text = $.NSString.alloc.initWithDataEncoding(complete, $.NSUTF8StringEncoding).js;
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let command;
    try {
      command = JSON.parse(line);
    } catch {
      continue;
    }
    handle(command);
  }
}

function tick() {
  const now = Date.now();
  const elapsed = (now - lastTick) / 1000;
  lastTick = now;
  for (const card of cards.slice()) {
    if (card.leaving) {
      if (now >= card.closeAt) finish(card);
    } else if (!card.hovered) {
      card.remaining -= elapsed;
      if (card.remaining <= 0) leave(card, "timeout");
    }
  }
}

// Exceptions thrown inside ObjC method implementations are swallowed by JXA.
function guarded(run) {
  return function (...args) {
    try {
      run.apply(this, args);
    } catch (error) {
      emit({ type: "failed", key: "", message: String(error) });
    }
  };
}

ObjC.registerSubclass({
  name: "BAHitView",
  superclass: "NSView",
  methods: {
    "acceptsFirstMouse:": { types: ["bool", ["id"]], implementation: () => true },
    "mouseEntered:": { types: ["void", ["id"]], implementation: guarded(function () { hover(this.identifier.js, true); }) },
    "mouseExited:": { types: ["void", ["id"]], implementation: guarded(function () { hover(this.identifier.js, false); }) },
    "mouseDown:": { types: ["void", ["id"]], implementation: () => {} },
    "mouseUp:": { types: ["void", ["id"]], implementation: guarded(function (event) { press(this.identifier.js, event.locationInWindow); }) },
  },
});

ObjC.registerSubclass({
  name: "BAController",
  superclass: "NSObject",
  methods: {
    "tick:": { types: ["void", ["id"]], implementation: guarded(() => tick()) },
    "stdinData:": {
      types: ["void", ["id"]],
      implementation: guarded((note) => {
        const data = note.userInfo.objectForKey($.NSFileHandleNotificationDataItem);
        if (Number(data.length) === 0) {
          shutdown();
          return;
        }
        receive(data);
        note.object.readInBackgroundAndNotify;
      }),
    },
  },
});

function run() {
  const app = $.NSApplication.sharedApplication;
  app.setActivationPolicy($.NSApplicationActivationPolicyAccessory);
  const controller = $.BAController.alloc.init;
  const stdin = $.NSFileHandle.fileHandleWithStandardInput;
  $.NSNotificationCenter.defaultCenter.addObserverSelectorNameObject(controller, "stdinData:", $.NSFileHandleReadCompletionNotification, stdin);
  stdin.readInBackgroundAndNotify;
  $.NSTimer.scheduledTimerWithTimeIntervalTargetSelectorUserInfoRepeats(TICK_S, controller, "tick:", $(), true);
  emit({ type: "ready" });
  app.run;
}
