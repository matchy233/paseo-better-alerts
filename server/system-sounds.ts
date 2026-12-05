import { readdir, stat } from "node:fs/promises";
import { posix, win32 } from "node:path";
import { MAX_SOUND_BYTES, type SystemSound } from "../shared/contracts";

export interface SoundFiles {
  readdir(directory: string): Promise<string[]>;
  stat(path: string): Promise<{ size: number; isFile(): boolean }>;
}

interface SoundFolder {
  directory: string;
  extensions: ReadonlySet<string>;
  path: typeof posix;
}

function soundFolder(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): SoundFolder | null {
  if (platform === "darwin") {
    return { directory: "/System/Library/Sounds", extensions: new Set([".aiff", ".aif"]), path: posix };
  }
  if (platform === "win32" && env.SystemRoot) {
    return { directory: win32.join(env.SystemRoot, "Media"), extensions: new Set([".wav"]), path: win32 };
  }
  return null;
}

async function loadable(files: SoundFiles, path: string): Promise<boolean> {
  try {
    const stats = await files.stat(path);
    return stats.isFile() && stats.size <= MAX_SOUND_BYTES;
  } catch {
    return false;
  }
}

async function soundsIn({ directory, extensions, path }: SoundFolder, files: SoundFiles): Promise<SystemSound[]> {
  const names = await files.readdir(directory).catch((): string[] => []);
  const sounds = await Promise.all(
    names
      .filter((file) => extensions.has(path.extname(file).toLowerCase()))
      .map(async (file) => {
        const full = path.join(directory, file);
        return (await loadable(files, full)) ? { name: path.parse(file).name, path: full } : null;
      }),
  );
  return sounds.filter((sound) => sound !== null).sort((a, b) => a.name.localeCompare(b.name));
}

interface ListerOptions {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  files?: SoundFiles;
}

export function createSystemSoundLister(options: ListerOptions = {}) {
  const { platform = process.platform, env = process.env, files = { readdir: (directory: string) => readdir(directory), stat } } = options;
  return async function list(): Promise<SystemSound[]> {
    const folder = soundFolder(platform, env);
    return folder ? soundsIn(folder, files) : [];
  };
}
