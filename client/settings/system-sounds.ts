import { useEffect, useState } from "react";
import type { NotificationSoundsInfo, SystemSound } from "../../shared/contracts";
import type { AlertsRuntime } from "../runtime/runtime";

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

export function useNotificationSoundsInfo(runtime: Pick<AlertsRuntime, "notificationSoundsInfo">): NotificationSoundsInfo | null {
  const [info, setInfo] = useState<NotificationSoundsInfo | null>(null);
  useEffect(() => {
    let active = true;
    void runtime.notificationSoundsInfo({ includeSounds: false }).then((found) => active && setInfo(found));
    return () => {
      active = false;
    };
  }, [runtime]);
  return info;
}

export function useAvailableSounds(
  runtime: Pick<AlertsRuntime, "listSystemSounds" | "notificationSoundsInfo">,
): SystemSound[] {
  const [sounds, setSounds] = useState<SystemSound[]>([]);
  useEffect(() => {
    let active = true;
    void Promise.all([runtime.listSystemSounds(), runtime.notificationSoundsInfo({ includeSounds: true })]).then(
      ([system, ns]) => {
        if (active) setSounds([...system, ...ns.sounds]);
      },
    );
    return () => {
      active = false;
    };
  }, [runtime]);
  return sounds;
}
