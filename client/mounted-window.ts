import type { ToastApi } from "@getpaseo/plugin/client/ui";
import type { AlertThemeColors } from "../shared/alerts";
import type { HostSummary } from "./runtime/observer";
import { isWeb } from "./web";

type HostsListener = (hosts: readonly HostSummary[]) => void;

export interface MountedWindow {
  theme: AlertThemeColors | null;
  toast: ToastApi | null;
  hosts(): readonly HostSummary[] | null;
  publishHosts(next: readonly HostSummary[]): void;
  onHosts(listener: HostsListener): () => void;
}

const MOUNTED_KEY = Symbol.for("paseo-better-alerts.mounted.v1");

function isMountedWindow(value: unknown): value is MountedWindow {
  return typeof value === "object" && value !== null && "publishHosts" in value && "onHosts" in value;
}

function createMountedWindow(): MountedWindow {
  let latestHosts: readonly HostSummary[] | null = null;
  const listeners = new Set<HostsListener>();
  return {
    theme: null,
    toast: null,
    hosts: () => latestHosts,
    publishHosts(next) {
      // Advertising hosts would let GPUI win alerts it cannot display or play.
      if (!isWeb()) return;
      latestHosts = next;
      for (const listener of [...listeners]) {
        try {
          listener(next);
        } catch {}
      }
    },
    onHosts(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export function mountedWindow(scope: object = globalThis): MountedWindow {
  const existing = Reflect.get(scope, MOUNTED_KEY);
  if (isMountedWindow(existing)) return existing;
  const created = createMountedWindow();
  Reflect.set(scope, MOUNTED_KEY, created);
  return created;
}
