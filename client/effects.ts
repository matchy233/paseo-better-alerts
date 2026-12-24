import { getPaseoClient, type PluginClientContext } from "@getpaseo/plugin/client";
import { settingsRpc } from "@getpaseo/plugin";
import type { AgentTarget } from "../shared/alerts";
import { CaptureTokenSchema, ClientIdSchema } from "../shared/ids";
import {
  claimWindowRpc, electAlertRpc, floatingClicksSubscription, listSystemSoundsRpc, loadSoundRpc,
  notificationSoundsInfoRpc, presenceSubscription, reportClientRpc, resolveNotificationSoundRpc, showFloatingRpc,
  type NotificationSoundsInfo,
} from "../shared/contracts";
import { leads } from "./runtime/peers";
import type { AlertsRuntimeDeps } from "./runtime/ports";
import type { AlertsRuntime } from "./runtime/runtime";
import {
  createLegacyCompatStore, createPre040CompatStore, createRpcSettingsStore, effectiveSettings, type SettingsStore,
} from "./runtime/settings-sync";
import { JUMP_SCREEN_ID, SETTINGS_ID, SETTINGS_SCREEN_ID } from "../shared/settings";
import type { PendingJump } from "./jump-screen";
import type { MountedWindow } from "./mounted-window";
import {
  desktopDaemonServerId, desktopPlatform, hostFontFamily, isWindowFocused, markWindowTitle, onWindowUse, osPlatform,
  requestSystemNotificationPermission, showSystemNotification, showToastCard, systemIdleMs, systemNotificationsSupported,
} from "./web";
import {
  composerFor, floatingPeers, isAgentFocused, peerSettingSnapshots, peerSettings, type AlertsWindow, type WindowPeer,
} from "./window";

const randomId = (prefix: string) =>
  `${prefix}${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;

const EMPTY_NOTIFICATION_SOUNDS_INFO: NotificationSoundsInfo = {
  available: false,
  pluginInstalled: false,
  pluginEnabled: false,
  settingsFound: false,
  settingsEnabled: false,
  hasSounds: false,
  sounds: [],
};

export function createSettingsStore(client: PluginClientContext, shared?: AlertsWindow): SettingsStore {
  const rpc = settingsRpc(SETTINGS_ID);
  return createRpcSettingsStore(
    {
      read: () => client.rpc(rpc.read, {}),
      write: (input) => client.rpc(rpc.write, input),
    },
    shared ? { resolvePeerSnapshots: () => peerSettingSnapshots(shared) } : undefined,
  );
}

/** `current` is read on every call: the runtime is created after the peer, because its deps need the peer. */
export function createSelfPeer(
  client: PluginClientContext,
  current: () => AlertsRuntime | null,
  shared?: AlertsWindow,
): WindowPeer {
  const v4Settings = createSettingsStore(client, shared);
  return {
    rank: () => current()?.rank() ?? null,
    syncRole: () => current()?.syncRole(),
    setHosts: (hosts) => current()?.setHosts(hosts),
    composers: (selector) => client.composers(selector),
    showFloating: async (request) => current()?.showFloatingHere(request) ?? "helper-failed",
    // Platform-independent fallback corner prevents macOS and Windows windows from ping-ponging a 0.3.2 host.
    settings: createLegacyCompatStore(v4Settings),
    currentSettings: createPre040CompatStore(v4Settings),
    v4Settings,
    openSettings: () => client.openSettings(SETTINGS_SCREEN_ID),
  };
}

export function createEffects(
  client: PluginClientContext,
  mounted: MountedWindow,
  shared: AlertsWindow,
  self: WindowPeer,
  beforeAttach?: (nextKey: string) => Promise<boolean>,
) {
  const pendingJump: PendingJump = { target: null };
  const clientId = ClientIdSchema.parse(randomId("c"));

  const deps: AlertsRuntimeDeps = {
    clientId,
    resolveApi: getPaseoClient,
    readSettings: async () => effectiveSettings(await peerSettings(self).read()),
    loadSound: (path) =>
      client.rpc(loadSoundRpc, { path }).catch(() => ({ ok: false, error: "read-failed" }) as const),
    listSystemSounds: () => client.rpc(listSystemSoundsRpc, {}).then(({ sounds }) => sounds).catch(() => []),
    notificationSoundsInfo: (input) =>
      client.rpc(notificationSoundsInfoRpc, input ?? { includeSounds: true }).catch(() => EMPTY_NOTIFICATION_SOUNDS_INFO),
    resolveNotificationSound: (input) =>
      client.rpc(resolveNotificationSoundRpc, input).catch(() => ({ status: "fallback" }) as const),
    playAudio: (input) => client.playAudio(input),
    async claimWindow() {
      const desktopDaemonId = await desktopDaemonServerId();
      const token = CaptureTokenSchema.parse(randomId("ba-"));
      const restore = markWindowTitle(token);
      try {
        return await client.rpc(claimWindowRpc, { clientId, token, desktopDaemonId });
      } catch {
        return { ok: false, reason: "helper-failed" } as const;
      } finally {
        restore();
      }
    },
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
    systemIdleMs,
    desktopPlatform,
    osPlatform,
    systemNotificationsSupported,
    requestSystemNotificationPermission,
    showSystemNotification,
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
    beforeAttach,
    isLeader: () => leads(shared.registry, self),
    rankChanged: () => shared.registry.changed(),
    floatingPeers: () => floatingPeers(shared, self),
  };

  return { deps, pendingJump };
}
