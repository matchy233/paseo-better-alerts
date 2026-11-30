import { getPaseoClient, type PluginClientContext } from "@getpaseo/plugin/client";
import type { ToastApi } from "@getpaseo/plugin/client/ui";
import { settingsRpc } from "@getpaseo/plugin";
import type { AgentTarget, AlertThemeColors } from "../shared/alerts";
import {
  claimWindowRpc, electAlertRpc, floatingClicksSubscription, loadSoundRpc, presenceSubscription, reportClientRpc, showFloatingRpc,
} from "../shared/contracts";
import { sameComposer } from "../shared/routing";
import type { AlertsRuntimeDeps } from "../shared/runtime";
import { AlertSettingsSchema, JUMP_SCREEN_ID, SETTINGS_ID } from "../shared/settings";
import type { PendingJump } from "./jump-screen";
import { desktopPlatform, isWindowFocused, markWindowTitle, onWindowFocus, showToastCard } from "./web";

export interface MountedState {
  theme: AlertThemeColors | null;
  hostId: string | null;
  toast: ToastApi | null;
}

const randomId = (prefix: string) =>
  `${prefix}${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;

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
    openPresence(onAttached, onClosed) {
      const handle = client.subscribe(presenceSubscription, { clientId }, onAttached, { onClosed });
      return { ready: handle.ready, release: () => handle() };
    },
    reportClient: (input) => client.rpc(reportClientRpc, input).then(() => {}),
    electAlert: (input) => client.rpc(electAlertRpc, input).then((result) => result.alert),
    onWindowFocus,
    desktopPlatform,
    isWindowFocused,
    isAgentFocused: (target: AgentTarget) =>
      target.hostId === mounted.hostId &&
      sameComposer(client.composers({ focused: true }), client.composers({ agentId: target.agentId })),
    theme: () => mounted.theme,
    showToast: showToastCard,
    openTarget(target) {
      if (target.type === "workspace") {
        pendingJump.target = target;
        client.openScreen({
          screenId: JUMP_SCREEN_ID,
          params: { hostId: target.hostId, workspaceId: target.workspaceId },
        });
        return;
      }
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
