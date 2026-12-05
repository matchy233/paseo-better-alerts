import { expect, it, vi } from "vitest";
import { createSystemSoundLister, type SoundFiles } from "../../server/system-sounds";
import { MAX_SOUND_BYTES } from "../../shared/contracts";

function files(entries: Record<string, number | "folder">): SoundFiles {
  return {
    readdir: vi.fn(async () => [...Object.keys(entries), "gone.wav", "gone.aiff"]),
    stat: async (path) => {
      const entry = entries[path.split(/[\\/]/).at(-1) ?? ""];
      if (entry === undefined) throw Object.assign(new Error("gone"), { code: "ENOENT" });
      return { size: entry === "folder" ? 64 : entry, isFile: () => entry !== "folder" };
    },
  };
}

it("lists the macOS system sounds by name, leaving out what cannot be loaded", async () => {
  const source = files({
    "Tink.aiff": 10, "Basso.AIF": MAX_SOUND_BYTES, "Big.aiff": MAX_SOUND_BYTES + 1,
    "Folder.aiff": "folder", "notes.txt": 10, "Other.wav": 10,
  });
  expect(await createSystemSoundLister({ platform: "darwin", env: {}, files: source })()).toEqual([
    { name: "Basso", path: "/System/Library/Sounds/Basso.AIF" },
    { name: "Tink", path: "/System/Library/Sounds/Tink.aiff" },
  ]);
  expect(source.readdir).toHaveBeenCalledWith("/System/Library/Sounds");
});

it("lists only the WAV files of the Windows media folder", async () => {
  const source = files({ "tada.WAV": 10, "Windows Ding.wav": 10, "Ring01.wav": MAX_SOUND_BYTES + 1, "onestop.mid": 10, "x.aiff": 10 });
  expect(await createSystemSoundLister({ platform: "win32", env: { SystemRoot: "C:\\Windows" }, files: source })()).toEqual([
    { name: "tada", path: "C:\\Windows\\Media\\tada.WAV" },
    { name: "Windows Ding", path: "C:\\Windows\\Media\\Windows Ding.wav" },
  ]);
  expect(source.readdir).toHaveBeenCalledWith("C:\\Windows\\Media");
});

it.each([["linux", {}], ["win32", {}]] as const)("lists nothing on %s without a sound folder", async (platform, env) => {
  const source = files({ "a.wav": 10 });
  expect(await createSystemSoundLister({ platform, env, files: source })()).toEqual([]);
  expect(source.readdir).not.toHaveBeenCalled();
});

it("lists nothing when the folder cannot be read", async () => {
  const source: SoundFiles = { ...files({}), readdir: async () => { throw new Error("access"); } };
  expect(await createSystemSoundLister({ platform: "darwin", env: {}, files: source })()).toEqual([]);
});

it.runIf(process.platform === "darwin")("reads the real folder of this machine", async () => {
  expect(await createSystemSoundLister()()).toContainEqual({ name: "Glass", path: "/System/Library/Sounds/Glass.aiff" });
});
