import { getPaseoClient, type PluginClientContext } from "@getpaseo/plugin/client";
import type { ToastApi } from "@getpaseo/plugin/client/ui";
import { settingsRpc } from "@getpaseo/plugin";
import { Platform } from "react-native";
import type { AlertTarget, AlertThemeColors } from "../shared/alerts";
import { claimWindowRpc, floatingClicksSubscription, loadSoundRpc, showFloatingRpc } from "../shared/contracts";
import { sameComposer } from "../shared/routing";
import type { AlertsRuntimeDeps, ToastCardRequest } from "../shared/runtime";
import { AlertSettingsSchema, JUMP_SCREEN_ID, SETTINGS_ID, type AlertKind } from "../shared/settings";
import type { PendingJump } from "./jump-screen";
import { desktopPlatform, isWindowFocused, markWindowTitle, showToastCard } from "./web";

export interface MountedState {
  theme: AlertThemeColors | null;
  hostId: string | null;
  toast: ToastApi | null;
}

const NATIVE_VARIANT = { completion: "success", needsInput: "warning", error: "error" } as const satisfies Record<
  AlertKind,
  string
>;

const randomId = (prefix: string) =>
  `${prefix}${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;

function showNativeToast(toast: ToastApi | null, request: ToastCardRequest): boolean {
  if (!toast) return false;
  const { card } = request;
  toast.show(`${card.badge}: ${card.title}. ${card.body}`, {
    variant: NATIVE_VARIANT[card.kind],
    durationMs: request.durationMs,
  });
  return true;
}

export function createEffects(client: PluginClientContext) {
  const mounted: MountedState = { theme: null, hostId: null, toast: null };
  const pendingJump: PendingJump = { target: null };
  const clientId = randomId("c");

  const deps: AlertsRuntimeDeps = {
    clientId,
    resolveApi: getPaseoClient,
    async readSettings() {
      try {
        const result = await client.rpc(settingsRpc(SETTINGS_ID).read, {});
        if (result.status !== "ready") return null;
        const parsed = AlertSettingsSchema.safeParse(result.values);
        return parsed.success ? parsed.data : null;
      } catch {
        return null;
      }
    },
    loadSound: (path) =>
      client.rpc(loadSoundRpc, { path }).catch(() => ({ ok: false, error: "read-failed" }) as const),
    playAudio: (input) => client.playAudio(input),
    async claimWindow() {
      const token = randomId("ba-");
      const restore = markWindowTitle(token);
      try {
        return await client.rpc(claimWindowRpc, { clientId, token });
      } catch {
        return { claimed: false, reason: "helper-failed" };
      } finally {
        restore();
      }
    },
    showFloating: (input) =>
      client.rpc(showFloatingRpc, input).catch(() => ({ shown: false, reason: "helper-failed" }) as const),
    openClickStream(onClick, onClosed) {
      const handle = client.subscribe(floatingClicksSubscription, { clientId }, onClick, { onClosed });
      return { ready: handle.ready, release: () => handle() };
    },
    desktopPlatform,
    isWindowFocused,
    isAgentFocused: (target: AlertTarget) =>
      target.hostId === mounted.hostId &&
      sameComposer(client.composers({ focused: true }), client.composers({ agentId: target.agentId })),
    theme: () => mounted.theme,
    showToast: (request) =>
      Platform.OS === "web" ? showToastCard(request) : showNativeToast(mounted.toast, request),
    openTarget(target) {
      const jump = () => {
        pendingJump.target = target;
        client.openScreen({ screenId: JUMP_SCREEN_ID, params: { hostId: target.hostId, agentId: target.agentId } });
      };
      const [composer] = target.hostId === mounted.hostId ? client.composers({ agentId: target.agentId }) : [];
      if (composer) composer.focus().catch(jump);
      else jump();
    },
  };

  return { deps, mounted, pendingJump };
}
