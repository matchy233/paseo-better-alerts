import { mkdir, mkdtemp, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  createNotificationSounds,
  isNotificationSoundRef,
  parseBundledAudioSource,
  parseBundledSoundsSource,
} from "../../server/notification-sounds";
import { createSoundLoader } from "../../server/sound-file";

function makeWav(sampleValue = 16000): Buffer {
  const bytes = Buffer.alloc(44 + 4);
  bytes.write("RIFF", 0, "ascii");
  bytes.writeUInt32LE(40, 4);
  bytes.write("WAVE", 8, "ascii");
  bytes.write("fmt ", 12, "ascii");
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(22050, 24);
  bytes.writeUInt32LE(44100, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write("data", 36, "ascii");
  bytes.writeUInt32LE(4, 40);
  bytes.writeInt16LE(sampleValue, 44);
  bytes.writeInt16LE(-sampleValue, 46);
  return bytes;
}

function makeMp3(): Buffer {
  // Valid ID3v2 header (0-byte tag) followed by a minimal MPEG-1 Layer III header sync.
  return Buffer.from([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xff, 0xfb, 0x90, 0x00, 0x00, 0x00]);
}

function makeOgg(): Buffer {
  return Buffer.from("OggS\x00\x02\x00\x00\x00\x00\x00\x00", "latin1");
}

async function createFakeInstall(paseoHome: string, options: { enabled?: boolean } = {}) {
  const pluginDir = path.join(paseoHome, "plugins", "notification-sounds", "rev-1", "checkout");
  await mkdir(path.join(pluginDir, "shared"), { recursive: true });
  await mkdir(path.join(pluginDir, "server"), { recursive: true });
  await writeFile(
    path.join(pluginDir, "paseo-plugin.json"),
    JSON.stringify({ id: "notification-sounds", name: "Notification sounds" }),
  );
  await writeFile(
    path.join(pluginDir, "shared", "bundled-sounds.ts"),
    [
      "// Generated",
      "export const BUNDLED_SOUNDS = [",
      '  {"id":"UI/Gentle mallet task completed","label":"Gentle mallet task completed","section":"UI"},',
      '  {"id":"UI/Woody two-tone chat knock","label":"Woody two-tone chat knock","section":"UI"},',
      '  {"id":"Game/Crisp coin collect ding","label":"Crisp coin collect ding","section":"Game"},',
      "];",
    ].join("\n"),
  );
  const mp3Base64 = makeMp3().toString("base64");
  await writeFile(
    path.join(pluginDir, "server", "bundled-audio.ts"),
    [
      "// Generated",
      "export const BUNDLED_AUDIO: Readonly<Record<string, string>> = {",
      `  "UI/Gentle mallet task completed": ${JSON.stringify(mp3Base64)},`,
      `  "UI/Woody two-tone chat knock": ${JSON.stringify(mp3Base64)},`,
      `  "Game/Crisp coin collect ding": ${JSON.stringify(mp3Base64)},`,
      "};",
    ].join("\n"),
  );
  await writeFile(
    path.join(paseoHome, "config.json"),
    JSON.stringify({
      plugins: {
        "notification-sounds": {
          source: "directory",
          path: pluginDir,
          enabled: options.enabled ?? true,
        },
      },
    }),
  );
  return { pluginDir, mp3Base64 };
}

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function makeTempHome(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "paseo-ns-test-"));
  tempDirs.push(dir);
  return dir;
}

describe("notification-sounds integration", () => {
  it("parses bundled sound catalog and base64 audio literals safely without code execution", () => {
    const sounds = parseBundledSoundsSource(
      'export const BUNDLED_SOUNDS = [\n  {"id":"UI/Ping","label":"Ping, [v1]","section":"UI"},\n];\nexport function helper() { return [1, 2]; }\n',
    );
    expect(sounds).toEqual([{ id: "UI/Ping", label: "Ping, [v1]", section: "UI" }]);

    const audio = parseBundledAudioSource(
      'export const BUNDLED_AUDIO = {\n  "UI/Ping": "SUQzAw==",\n};\nexport const OTHER = { "ignored": "x" };\n',
    );
    expect(audio.get("UI/Ping")).toBe("SUQzAw==");
    expect(audio.has("ignored")).toBe(false);
    expect(isNotificationSoundRef("ns:bundled:UI/Ping")).toBe(true);
    expect(isNotificationSoundRef("C:\\Windows\\Media\\chimes.wav")).toBe(false);
  });

  it("discovers bundled, classic, and custom library sounds and loads them via loadSound", async () => {
    const paseoHome = await makeTempHome();
    await createFakeInstall(paseoHome, { enabled: true });

    const customDir = path.join(paseoHome, "notification-sounds", "Alerts");
    await mkdir(customDir, { recursive: true });
    await writeFile(path.join(customDir, "desk_bell.wav"), makeWav(12000));
    await writeFile(path.join(customDir, "soft.ogg"), makeOgg());
    await writeFile(path.join(customDir, "notes.txt"), "ignore me");

    const ns = createNotificationSounds({ paseoHome });
    const info = await ns.inspect();
    expect(info.available).toBe(true);
    expect(info.pluginInstalled).toBe(true);
    expect(info.pluginEnabled).toBe(true);
    expect(info.settingsFound).toBe(false);
    expect(info.settingsEnabled).toBe(true);
    expect(info.hasSounds).toBe(true);

    // Status-only inspection (General tab) omits custom filenames and catalog entries.
    const statusOnly = await ns.inspect({ includeSounds: false });
    expect(statusOnly).toEqual({
      available: true,
      pluginInstalled: true,
      pluginEnabled: true,
      settingsFound: false,
      settingsEnabled: true,
      hasSounds: true,
      sounds: [],
    });

    const paths = info.sounds.map((s) => s.path);
    expect(paths).toContain("ns:bundled:UI/Gentle mallet task completed");
    expect(paths).toContain("ns:bundled:Game/Crisp coin collect ding");
    expect(paths).toContain("ns:custom:Alerts/desk_bell.wav");
    expect(paths).toContain("ns:custom:Alerts/soft.ogg");
    expect(paths).toContain("ns:builtin:chime");
    expect(paths).not.toContain("ns:custom:Alerts/notes.txt");

    const load = createSoundLoader(undefined, ns);
    const absoluteWav = path.join(customDir, "desk_bell.wav");
    const directFile = await load(absoluteWav);
    expect(directFile.ok).toBe(true);
    if (directFile.ok) expect(directFile.mimeType).toBe("audio/wav");

    const bundled = await load("ns:bundled:Game/Crisp coin collect ding");
    expect(bundled.ok).toBe(true);
    if (bundled.ok) expect(bundled.mimeType).toBe("audio/mpeg");

    const customWav = await load("ns:custom:Alerts/desk_bell.wav");
    expect(customWav.ok).toBe(true);
    if (customWav.ok) expect(customWav.mimeType).toBe("audio/wav");

    const customOgg = await load("ns:custom:Alerts/soft.ogg");
    expect(customOgg.ok).toBe(true);
    if (customOgg.ok) expect(customOgg.mimeType).toBe("audio/ogg");

    const classic = await load("ns:builtin:chime");
    expect(classic.ok).toBe(true);
    if (classic.ok) expect(classic.mimeType).toBe("audio/wav");

    await writeFile(path.join(customDir, "corrupt.wav"), "not-a-wav");
    expect(await load("ns:custom:Alerts/corrupt.wav")).toEqual({ ok: false, error: "invalid-audio" });
    expect(await load("ns:builtin:does-not-exist")).toEqual({ ok: false, error: "not-found" });
    expect(await load("ns:custom:../escape.wav")).toEqual({ ok: false, error: "not-found" });
    expect(await load("ns:bundled:Missing/Sound")).toEqual({ ok: false, error: "not-found" });
  });

  it("resolves Notification sounds settings, project/provider rule precedence, volume scaling, and terminal fallback", async () => {
    const paseoHome = await makeTempHome();
    await createFakeInstall(paseoHome, { enabled: true });

    const customDir = path.join(paseoHome, "notification-sounds");
    await mkdir(customDir, { recursive: true });
    await writeFile(path.join(customDir, "loud.wav"), makeWav(20000));

    const settingsDir = path.join(paseoHome, "plugin-settings", "notification-sounds");
    await mkdir(settingsDir, { recursive: true });
    await writeFile(
      path.join(settingsDir, "sounds.json"),
      JSON.stringify({
        version: 1,
        values: {
          // Turning off Notification sounds' own master switch avoids double sounds while letting Better alerts still resolve mappings.
          enabled: false,
          volume: 50,
          events: {
            finished: { enabled: true, sound: "custom:loud.wav" },
            error: { enabled: false, sound: "bundled:UI/Gentle mallet task completed" },
            permission: { enabled: true, sound: "builtin:chime" },
            question: { enabled: true, sound: "bundled:Game/Crisp coin collect ding" },
            plan: { enabled: true, sound: "none" },
          },
          providerRules: {
            claude: {
              name: "Claude",
              mode: "custom",
              events: { finished: "bundled:Game/Crisp coin collect ding" },
            },
            codex: {
              name: "Codex",
              mode: "muted",
              events: {},
            },
          },
          projectRules: {
            proj_alpha: {
              name: "Alpha",
              mode: "custom",
              events: { finished: "builtin:ding", permission: "" },
            },
            proj_muted: {
              name: "Muted",
              mode: "muted",
              events: {},
            },
          },
        },
      }),
    );

    const ns = createNotificationSounds({ paseoHome });
    const info = await ns.inspect();
    expect(info.settingsFound).toBe(true);
    expect(info.settingsEnabled).toBe(false);

    // Global finished uses custom:loud.wav scaled to 50% volume (perceptual gain = 0.25 -> 20000 * 0.25 = 5000).
    const globalFinished = await ns.resolve({ kind: "completion", provider: "other", projectId: null });
    expect(globalFinished.status).toBe("play");
    if (globalFinished.status === "play") {
      expect(globalFinished.mimeType).toBe("audio/wav");
      const decoded = Buffer.from(globalFinished.base64, "base64");
      expect(decoded.readInt16LE(44)).toBe(5000);
    }

    // Provider rule accepts "provider/model" and overrides global event sound.
    const providerFinished = await ns.resolve({ kind: "completion", provider: "claude/opus", projectId: null });
    expect(providerFinished.status).toBe("play");
    if (providerFinished.status === "play") expect(providerFinished.mimeType).toBe("audio/mpeg");

    // Project rule overrides provider rule.
    const projectFinished = await ns.resolve({ kind: "completion", provider: "claude/opus", projectId: "proj_alpha" });
    expect(projectFinished.status).toBe("play");
    if (projectFinished.status === "play") expect(projectFinished.mimeType).toBe("audio/wav");

    // Muted project / muted provider / disabled event / "none" sound all return silent.
    expect(await ns.resolve({ kind: "completion", provider: "claude", projectId: "proj_muted" })).toEqual({ status: "silent" });
    expect(await ns.resolve({ kind: "completion", provider: "codex/gpt", projectId: null })).toEqual({ status: "silent" });
    expect(await ns.resolve({ kind: "error", provider: null, projectId: null })).toEqual({ status: "silent" });
    expect(await ns.resolve({ kind: "planReady", provider: null, projectId: null })).toEqual({ status: "silent" });

    // Builtin synthesized sound works for needsInput -> permission, and empty project slot falls through.
    const permission = await ns.resolve({ kind: "needsInput", provider: null, projectId: "proj_alpha" });
    expect(permission.status).toBe("play");

    // Lookup failures fail closed (silent) so muted projects are never bypassed.
    expect(
      await ns.resolve({ kind: "completion", provider: "claude", projectId: null, projectLookupFailed: true }),
    ).toEqual({ status: "silent" });

    // Terminal events are not part of Notification sounds and cleanly fall back to Better alerts.
    expect(await ns.resolve({ kind: "terminalNeedsInput", provider: null, projectId: null })).toEqual({ status: "fallback" });
    expect(await ns.resolve({ kind: "terminalFinished", provider: null, projectId: null })).toEqual({ status: "fallback" });
  });

  it("refuses symlinked files inside the custom sound library and falls back cleanly when uninstalled", async () => {
    const paseoHome = await makeTempHome();
    const emptyNs = createNotificationSounds({ paseoHome });
    expect(await emptyNs.inspect()).toEqual({
      available: false,
      pluginInstalled: false,
      pluginEnabled: false,
      settingsFound: false,
      settingsEnabled: false,
      hasSounds: false,
      sounds: [],
    });
    expect(await emptyNs.resolve({ kind: "completion", provider: null, projectId: null, projectLookupFailed: true })).toEqual({
      status: "fallback",
    });
    expect(await emptyNs.loadRef("ns:custom:NUL.wav")).toEqual({ ok: false, error: "not-found" });

    const outside = path.join(paseoHome, "outside.wav");
    await writeFile(outside, makeWav(9000));
    const customDir = path.join(paseoHome, "notification-sounds");
    await mkdir(customDir, { recursive: true });
    let symlinkCreated = false;
    try {
      await symlink(outside, path.join(customDir, "linked.wav"));
      symlinkCreated = true;
    } catch {
      // Unprivileged Windows without Developer Mode may disallow file symlinks.
    }
    if (symlinkCreated) {
      const info = await emptyNs.inspect();
      expect(info.sounds.map((s) => s.path)).not.toContain("ns:custom:linked.wav");
      expect(await emptyNs.loadRef("ns:custom:linked.wav")).toEqual({ ok: false, error: "not-a-file" });
    }

    // Swapping a validated file between pre-open confinement check and open() is caught by handle identity verification.
    const racingFile = path.join(customDir, "race.wav");
    const replacement = path.join(paseoHome, "swapped.wav");
    await writeFile(racingFile, makeWav(4000));
    await writeFile(replacement, makeWav(24000));
    const racingNs = createNotificationSounds({
      paseoHome,
      beforeCustomOpen: async (target) => {
        await rename(target, path.join(paseoHome, "old-race.wav"));
        await rename(replacement, target);
      },
    });
    expect(await racingNs.loadRef("ns:custom:race.wav")).toEqual({ ok: false, error: "not-a-file" });

    // Swapping a parent directory via a junction/directory symlink between check and open is also caught.
    const subDir = path.join(customDir, "sub");
    const outsideDir = path.join(paseoHome, "outside-dir");
    await mkdir(subDir, { recursive: true });
    await mkdir(outsideDir, { recursive: true });
    await writeFile(path.join(subDir, "clip.wav"), makeWav(5000));
    await writeFile(path.join(outsideDir, "clip.wav"), makeWav(25000));
    let dirLinkSupported = true;
    const racingDirNs = createNotificationSounds({
      paseoHome,
      beforeCustomOpen: async () => {
        await rename(subDir, path.join(paseoHome, "sub-backup"));
        try {
          await symlink(outsideDir, subDir, process.platform === "win32" ? "junction" : "dir");
        } catch {
          dirLinkSupported = false;
          await rename(path.join(paseoHome, "sub-backup"), subDir);
        }
      },
    });
    const dirRaceResult = await racingDirNs.loadRef("ns:custom:sub/clip.wav");
    if (dirLinkSupported) {
      expect(dirRaceResult).toEqual({ ok: false, error: "not-a-file" });
    }
  });

  it("discovers scoped npm plugin installs under plugins/notification-sounds without config.json", async () => {
    const paseoHome = await makeTempHome();
    const scopedDir = path.join(
      paseoHome,
      "plugins",
      "notification-sounds",
      "72932aa3-dcef-4126-a33c-6401e6001274",
      "node_modules",
      "@benklingner",
      "notification-sounds",
    );
    await mkdir(path.join(scopedDir, "shared"), { recursive: true });
    await mkdir(path.join(scopedDir, "server"), { recursive: true });
    await writeFile(path.join(scopedDir, "paseo-plugin.json"), JSON.stringify({ id: "notification-sounds" }));
    await writeFile(
      path.join(scopedDir, "shared", "bundled-sounds.ts"),
      'export const BUNDLED_SOUNDS = [{"id":"UI/Scoped","label":"Scoped","section":"UI"}];',
    );
    await writeFile(
      path.join(scopedDir, "server", "bundled-audio.ts"),
      `export const BUNDLED_AUDIO = {"UI/Scoped": ${JSON.stringify(makeMp3().toString("base64"))}};`,
    );

    const ns = createNotificationSounds({ paseoHome });
    const info = await ns.inspect();
    expect(info.pluginInstalled).toBe(true);
    expect(info.pluginEnabled).toBe(false);
    expect(info.sounds.map((s) => s.path)).toContain("ns:bundled:UI/Scoped");
    expect((await ns.loadRef("ns:bundled:UI/Scoped")).ok).toBe(true);
  });
});
