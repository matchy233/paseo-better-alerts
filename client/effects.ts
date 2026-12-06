import { getPaseoClient, type PluginClientContext } from "@getpaseo/plugin/client";
import { settingsRpc } from "@getpaseo/plugin";
import type { AgentTarget } from "../shared/alerts";
import { CaptureTokenSchema, ClientIdSchema } from "../shared/ids";
import {
  claimWindowRpc, daemonIdRpc, electAlertRpc, floatingClicksSubscription, listSystemSoundsRpc, loadSoundRpc, presenceSubscription, reportClientRpc,
  showFloatingRpc,
} from "../shared/contracts";
import { claimLocalWindow } from "./runtime/local-claim";
import { leads } from "./runtime/peers";
import type { AlertsRuntimeDeps } from "./runtime/ports";
import type { AlertsRuntime } from "./runtime/runtime";
import type { SettingsStore } from "./runtime/settings-sync";
import { AlertSettingsSchema, JUMP_SCREEN_ID, SETTINGS_ID, SETTINGS_SCREEN_ID } from "../shared/settings";
import type { PendingJump } from "./jump-screen";
import type { MountedWindow } from "./mounted-window";
import { desktopDaemonServerId, desktopPlatform, hostFontFamily, isWindowFocused, markWindowTitle, onWindowUse, showToastCard } from "./web";
import { composerFor, floatingPeers, isAgentFocused, type AlertsWindow, type WindowPeer } from "./window";

const randomId = (prefix: string) =>
  `${prefix}${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;

export function createSettingsStore(client: PluginClientContext): SettingsStore {
  const rpc = settingsRpc(SETTINGS_ID);
  return {
    async read() {
      try {
        const result = await client.rpc(rpc.read, {});
        const parsed = AlertSettingsSchema.safeParse(result.status === "ready" ? result.values : undefined);
        return { revision: result.revision, values: parsed.success ? parsed.data : null };
      } catch {
        return null;
      }
    },
    async write(revision, values) {
      try {
        return (await client.rpc(rpc.write, { revision, values })).status === "saved";
      } catch {
        return false;
      }
    },
  };
}

/** `current` is read on every call: the runtime is created after the peer, because its deps need the peer. */
export function createSelfPeer(client: PluginClientContext, current: () => AlertsRuntime | null): WindowPeer {
  return {
    rank: () => current()?.rank() ?? null,
    syncRole: () => current()?.syncRole(),
    setHosts: (hosts) => current()?.setHosts(hosts),
    composers: (selector) => client.composers(selector),
    showFloating: async (request) => current()?.showFloatingHere(request) ?? "helper-failed",
    settings: createSettingsStore(client),
    openSettings: () => client.openSettings(SETTINGS_SCREEN_ID),
  };
}

export function createEffects(
  client: PluginClientContext,
  mounted: MountedWindow,
  shared: AlertsWindow,
  self: WindowPeer,
) {
  const pendingJump: PendingJump = { target: null };
  const clientId = ClientIdSchema.parse(randomId("c"));

  const deps: AlertsRuntimeDeps = {
    clientId,
    resolveApi: getPaseoClient,
    readSettings: async () => (await self.settings.read())?.values ?? null,
    loadSound: (path) =>
      client.rpc(loadSoundRpc, { path }).catch(() => ({ ok: false, error: "read-failed" }) as const),
    listSystemSounds: () => client.rpc(listSystemSoundsRpc, {}).then(({ sounds }) => sounds).catch(() => []),
    playAudio: (input) => client.playAudio(input),
    claimWindow: () =>
      claimLocalWindow({
        desktopPlatform,
        desktopDaemonId: desktopDaemonServerId,
        serverDaemonId: () => client.rpc(daemonIdRpc, {}).then(({ serverId }) => serverId),
        async claim() {
          const token = CaptureTokenSchema.parse(randomId("ba-"));
          const restore = markWindowTitle(token);
          try {
            return await client.rpc(claimWindowRpc, { clientId, token });
          } catch {
            return { ok: false, reason: "helper-failed" } as const;
          } finally {
            restore();
          }
        },
      }),
    showFloating: (input) =>
      client.rpc(showFloatingRpc, input).catch(() => ({ ok: false, reason: "helper-failed" }) as const),
    openClickStream(onClick, onClosed) {
      const handle = client.subscribe(floatingClicksSubscription, { clientId }, onClick, { onClosed });
      return { ready: handle.ready, release: () => handle() };
    },
    openPresence(onAttached, onClosed) {
      const handle = client.subscribe(presenceSubscription, { clientId }, (event) => onAttached(event.key ?? null), { onClosed });
      return { ready: handle.ready, release: () => handle() };
    },
    reportClient: (input) => client.rpc(reportClientRpc, input).then(() => {}),
    electAlert: (input) => client.rpc(electAlertRpc, input).then((result) => result.alert),
    onWindowUse,
    desktopPlatform,
    isWindowFocused,
    isAgentFocused: (target: AgentTarget) => isAgentFocused(shared, target.agentId),
    theme: () => mounted.theme,
    hostFontFamily,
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
      const composer = composerFor(shared, target.agentId);
      if (composer) composer.focus().catch(jump);
      else jump();
    },
    isLeader: () => leads(shared.registry, self),
    rankChanged: () => shared.registry.changed(),
    floatingPeers: () => floatingPeers(shared, self),
  };

  return { deps, pendingJump };
}
