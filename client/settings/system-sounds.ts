import { useEffect, useState } from "react";
import type { SystemSound } from "../../shared/contracts";

export const DEFAULT_CHOICE = "";
export const CUSTOM_CHOICE = "custom";

export interface SoundChoice {
  value: string;
  options: { label: string; value: string }[];
}

export function soundChoice(sounds: readonly SystemSound[], soundPath: string, defaultLabel: string): SoundChoice {
  const options = [
    { label: defaultLabel, value: DEFAULT_CHOICE },
    ...sounds.map((sound) => ({ label: sound.name, value: sound.path })),
  ];
  if (soundPath === "") return { value: DEFAULT_CHOICE, options };
  if (sounds.some((sound) => sound.path === soundPath)) return { value: soundPath, options };
  return { value: CUSTOM_CHOICE, options: [...options, { label: "Custom file", value: CUSTOM_CHOICE }] };
}

export function chosenPath(value: string): string | null {
  return value === CUSTOM_CHOICE ? null : value;
}

export function useSystemSounds(list: () => Promise<SystemSound[]>): SystemSound[] {
  const [sounds, setSounds] = useState<SystemSound[]>([]);
  useEffect(() => {
    let active = true;
    void list().then((found) => active && setSounds(found));
    return () => {
      active = false;
    };
  }, [list]);
  return sounds;
}
