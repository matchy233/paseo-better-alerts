import { createHash } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ATTENTION_EVENT, TERMINAL_ATTENTION_EVENT } from "../../../client/runtime/attention";
import type { AttentionApi, AttentionObserver } from "../../../client/runtime/observer";
import { createAlertsRuntime, type AlertsRuntime, type AlertsRuntimeDeps } from "../../../client/runtime/runtime";
import { createElection } from "../../../server/election";
import { AlertSettingsSchema } from "../../../shared/settings";
import { agentId, clientId, hostId, workspaceId } from "../../ids";

const host = { hostId: hostId("server"), label: "Test", status: "online" };
const target = { type: "agent" as const, hostId: hostId("server"), agentId: agentId("agent"), workspaceId: null };
const theme = {
  surface1: "#111111", border: "#333333", foreground: "#eeeeee", foregroundMuted: "#aaaaaa",
  statusSuccess: "#44cc66", statusWarning: "#ffaa11", statusDanger: "#cc4444",
};
const goodSound = { ok: true, base64: "AA==", mimeType: "audio/mpeg" } as const;

const runtimes: AlertsRuntime[] = [];
function fixture(
  agentSnapshot: {
    title?: string | null;
    provider?: string;
    cwd?: string;
    workspaceId?: string;
    pendingPermissions?: readonly { kind?: string }[];
  } | null = { title: "Agent" },
  apiOverrides?: Partial<Pick<AttentionApi, "workspaces" | "projects">>,
) {
  let observer: AttentionObserver | undefined;
  const api: AttentionApi = {
    agents: { ref: () => ({ refresh: async () => undefined, current: () => agentSnapshot }) },
    workspaces: apiOverrides?.workspaces ?? { ref: () => ({ refresh: async () => ({ projectId: "p1" }) }) },
    ...(apiOverrides?.projects ? { projects: apiOverrides.projects } : {}),
    observeEvents: () => ({
      subscribe(next) { observer = next; return () => {}; },
      release: async () => {},
    }),
  };
  const clicks: Parameters<AlertsRuntimeDeps["openClickStream"]>[0][] = [];
  let onUseListener: (() => void) | undefined;
  const presenceRelease = vi.fn();
  const removeUse = vi.fn();
  const deps = {
    clientId: clientId("test"),
    resolveApi: vi.fn(() => api),
    readSettings: vi.fn<AlertsRuntimeDeps["readSettings"]>().mockResolvedValue(AlertSettingsSchema.parse({})),
    loadSound: vi.fn<AlertsRuntimeDeps["loadSound"]>().mockResolvedValue(goodSound),
    playAudio: vi.fn<AlertsRuntimeDeps["playAudio"]>().mockResolvedValue(undefined),
    listSystemSounds: vi.fn<AlertsRuntimeDeps["listSystemSounds"]>().mockResolvedValue([]),
    claimWindow: vi.fn<AlertsRuntimeDeps["claimWindow"]>().mockResolvedValue({ ok: true }),
    showFloating: vi.fn<AlertsRuntimeDeps["showFloating"]>().mockResolvedValue({ ok: true }),
    openClickStream: vi.fn<AlertsRuntimeDeps["openClickStream"]>((click) => {
      clicks.push(click);
      return { ready: Promise.resolve(), release: vi.fn() };
    }),
    desktopPlatform: vi.fn<AlertsRuntimeDeps["desktopPlatform"]>().mockReturnValue(null),
    osPlatform: vi.fn<AlertsRuntimeDeps["osPlatform"]>().mockReturnValue("win32"),
    systemNotificationsSupported: vi.fn<AlertsRuntimeDeps["systemNotificationsSupported"]>().mockReturnValue(true),
    showSystemNotification: vi.fn<AlertsRuntimeDeps["showSystemNotification"]>().mockResolvedValue(null),
    isWindowFocused: vi.fn(() => false),
    isAgentFocused: vi.fn(() => false),
    theme: vi.fn<AlertsRuntimeDeps["theme"]>().mockReturnValue(theme),
    hostFontFamily: vi.fn<AlertsRuntimeDeps["hostFontFamily"]>().mockReturnValue(null),
    showToast: vi.fn<AlertsRuntimeDeps["showToast"]>().mockReturnValue(true),
    openTarget: vi.fn(),
    openPresence: vi.fn<AlertsRuntimeDeps["openPresence"]>(() => ({ ready: Promise.resolve(), release: presenceRelease })),
    reportClient: vi.fn<AlertsRuntimeDeps["reportClient"]>().mockResolvedValue(undefined),
    electAlert: vi.fn<AlertsRuntimeDeps["electAlert"]>().mockResolvedValue(true),
    systemIdleMs: vi.fn<NonNullable<AlertsRuntimeDeps["systemIdleMs"]>>().mockResolvedValue(null),
    onWindowUse: vi.fn<AlertsRuntimeDeps["onWindowUse"]>((listener) => {
      onUseListener = listener;
      return removeUse;
    }),
    isLeader: vi.fn(() => true),
    rankChanged: vi.fn(),
    floatingPeers: vi.fn<AlertsRuntimeDeps["floatingPeers"]>(() => []),
  } satisfies AlertsRuntimeDeps;
  function start() {
    const runtime = createAlertsRuntime(deps);
    runtimes.push(runtime);
    runtime.setHosts([host]);
    return runtime;
  }
  let turn = 0;
  function alert(overrides?: {
    timestamp?: string;
    notification?: { title: string; body: string; data: { workspaceId?: string } };
  }) {
    observer?.update({
      type: ATTENTION_EVENT,
      payload: {
        agentId: "agent",
        reason: "permission",
        timestamp: overrides?.timestamp ?? String(++turn),
        ...(overrides?.notification ? { notification: overrides.notification } : {}),
      },
    });
    return vi.advanceTimersByTimeAsync(0);
  }
  function terminalAlert(reason: "needs_input" | "finished") {
    observer?.update({
      type: TERMINAL_ATTENTION_EVENT,
      payload: { terminalId: "t1", cwd: "/repo", workspaceId: "w1", reason, title: "x", body: "build" },
    });
    return vi.advanceTimersByTimeAsync(0);
  }
  const useWindow = () => onUseListener?.();
  return { deps, start, alert, terminalAlert, useWindow, clicks, presenceRelease, removeUse };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.dispose();
  vi.useRealTimers();
});

it("delivers nothing when settings are unreadable or muted, and keeps sound and visual independent", async () => {
  const { deps, start, alert } = fixture();
  deps.readSettings.mockResolvedValueOnce(null).mockResolvedValueOnce(AlertSettingsSchema.parse({ muted: true }));
  start();
  await alert();
  await alert();
  expect(deps.showToast).not.toHaveBeenCalled();
  expect(deps.playAudio).not.toHaveBeenCalled();

  deps.showToast.mockImplementationOnce(() => { throw new Error("surface"); });
  await alert();
  expect(deps.playAudio).toHaveBeenCalledOnce();
});

it("uses floating cards on desktop, falls back to toast on helper failure, and navigates on click", async () => {
  const { deps, start, alert, clicks } = fixture();
  deps.desktopPlatform.mockReturnValue("win32");
  start();
  await alert();
  expect(deps.showFloating).toHaveBeenCalledOnce();
  clicks[0]({ cardId: "c1", target });
  expect(deps.openTarget).toHaveBeenCalledWith(target);

  deps.showFloating.mockResolvedValueOnce({ ok: false, reason: "helper-failed" });
  await alert();
  expect(deps.showToast).toHaveBeenCalledOnce();
});

it("delegates floating cards to peer daemons when the local daemon has no window, then falls back to toast", async () => {
  const { deps, start, alert } = fixture();
  deps.desktopPlatform.mockReturnValue("win32");
  deps.claimWindow.mockResolvedValue({ ok: false, reason: "no-window" });
  const peer = { showFloating: vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce("no-window") };
  deps.floatingPeers.mockReturnValue([peer]);
  start();

  await alert();
  expect(peer.showFloating).toHaveBeenCalledTimes(1);
  expect(deps.showToast).not.toHaveBeenCalled();

  await alert();
  expect(deps.showToast).toHaveBeenCalledOnce();
});

it("delivers terminal alerts and opens the workspace target on floating click", async () => {
  const { deps, start, terminalAlert, clicks } = fixture();
  deps.desktopPlatform.mockReturnValue("darwin");
  start();
  await terminalAlert("needs_input");
  expect(deps.showFloating).toHaveBeenCalledOnce();
  const wsTarget = { type: "workspace" as const, hostId: hostId("server"), workspaceId: workspaceId("w1") };
  clicks[0]({ cardId: "t1", target: wsTarget });
  expect(deps.openTarget).toHaveBeenCalledWith(wsTarget);
});

it("gates alerts by window election and falls open when election RPC fails", async () => {
  const { deps, start, alert } = fixture();
  deps.electAlert.mockResolvedValueOnce(false).mockRejectedValueOnce(new Error("offline"));
  start();

  await alert();
  expect(deps.showToast).not.toHaveBeenCalled();

  await alert();
  expect(deps.showToast).toHaveBeenCalledOnce();
});

it("releases presence and window listeners on dispose and ignores clicks afterward", async () => {
  const { deps, start, alert, presenceRelease, removeUse } = fixture();
  const runtime = start();
  await alert();
  const [delivered] = deps.showToast.mock.calls[0];
  runtime.dispose();
  delivered.onPress();
  expect(presenceRelease).toHaveBeenCalledOnce();
  expect(removeUse).toHaveBeenCalledOnce();
  expect(deps.openTarget).not.toHaveBeenCalled();
});

it("classifies permission events into needsInput, question, and planReady using the latest pending permission", async () => {
  const snapshot: { title: string; pendingPermissions: { kind: string }[] } = {
    title: "Agent",
    pendingPermissions: [{ kind: "tool" }, { kind: "question" }],
  };
  const { deps, start, alert } = fixture(snapshot);
  start();

  await alert();
  expect(deps.showToast.mock.calls.at(-1)?.[0].card).toMatchObject({ kind: "question", badge: "Question" });

  snapshot.pendingPermissions = [{ kind: "plan" }];
  await alert();
  expect(deps.showToast.mock.calls.at(-1)?.[0].card).toMatchObject({ kind: "planReady", badge: "Plan ready" });

  snapshot.pendingPermissions = [{ kind: "tool" }];
  await alert();
  expect(deps.showToast.mock.calls.at(-1)?.[0].card).toMatchObject({ kind: "needsInput", badge: "Needs permission" });
});

it("refreshes OS system idle time and passes configured idleTimeoutMs to election", async () => {
  const { deps, start, alert } = fixture();
  const systemIdleMs = vi.fn<() => Promise<number | null>>().mockResolvedValue(2_000);
  const withIdle = { ...deps, systemIdleMs };
  withIdle.readSettings.mockResolvedValue(AlertSettingsSchema.parse({ idleTimeoutMinutes: 3 }));
  const runtime = createAlertsRuntime(withIdle);
  runtimes.push(runtime);
  runtime.setHosts([host]);

  await vi.advanceTimersByTimeAsync(5_000);
  expect(withIdle.reportClient).toHaveBeenCalledWith(expect.objectContaining({ used: false, idleMs: 2_000 }));

  systemIdleMs.mockResolvedValue(500);
  await alert();
  expect(withIdle.electAlert).toHaveBeenCalledWith(expect.objectContaining({
    clientId: withIdle.clientId,
    hostId: host.hostId,
    idleTimeoutMs: 180_000,
    eventKey: expect.stringMatching(/^[0-9a-f]{64}$/),
  }));
});

it("hashes eventKeys with SHA-256 without leaking plaintext content and stays identical across per-socket timestamps", async () => {
  const { deps: depsA, start: startA, alert: alertA, terminalAlert: terminalAlertA } = fixture();
  const { deps: depsB, start: startB, alert: alertB } = fixture();
  startA();
  startB();

  await alertA({
    timestamp: "2026-04-12T00:00:01.001Z",
    notification: { title: "Secret Agent 标题 🔔", body: "top-secret-token-123", data: {} },
  });
  await alertB({
    timestamp: "2026-04-12T00:00:01.002Z",
    notification: { title: "Secret Agent 标题 🔔", body: "top-secret-token-123", data: {} },
  });

  const expectedHash = createHash("sha256")
    .update(JSON.stringify([host.hostId, "agent", "agent", "permission", "Secret Agent 标题 🔔", "top-secret-token-123"]))
    .digest("hex");
  const keyA = depsA.electAlert.mock.calls[0][0].eventKey as string;
  const keyB = depsB.electAlert.mock.calls[0][0].eventKey as string;
  expect(keyA).toBe(expectedHash);
  expect(keyA).toBe(keyB);
  expect(keyA).not.toContain("Secret Agent");
  expect(keyA).not.toContain("top-secret-token-123");

  await terminalAlertA("needs_input");
  const termKey = depsA.electAlert.mock.calls[1][0].eventKey as string;
  expect(termKey).toMatch(/^[0-9a-f]{64}$/);
  expect(termKey).not.toContain("/repo");
  expect(termKey).not.toContain("build");
});

it("reports elapsed idleMs on trailing use flushes instead of fabricating fresh activity", async () => {
  const { deps, start, useWindow } = fixture();
  deps.systemIdleMs.mockResolvedValue(0);
  start();
  deps.reportClient.mockClear();

  useWindow();
  expect(deps.reportClient).toHaveBeenLastCalledWith(expect.objectContaining({ used: true, idleMs: 0 }));

  await vi.advanceTimersByTimeAsync(100);
  useWindow();
  deps.reportClient.mockClear();

  // A passive OS activity poll fires before the trailing use flush; it must not turn OS activity into used: true.
  await vi.advanceTimersByTimeAsync(4_900);
  expect(deps.reportClient).toHaveBeenCalledWith(expect.objectContaining({ used: false, idleMs: 0 }));
  expect(deps.reportClient).toHaveBeenCalledWith(expect.objectContaining({ used: true, idleMs: 4_900 }));
});

it("shows silent system notifications with custom sound, falls back to toast on denial or late error, and resolves system corner per OS", async () => {
  const { deps, start, alert } = fixture();
  deps.readSettings.mockResolvedValue(AlertSettingsSchema.parse({ backgroundSurface: "system", floatingCorner: "system" }));
  deps.osPlatform.mockReturnValue("darwin");
  const runtime = start();

  await alert();
  expect(deps.showSystemNotification).toHaveBeenCalledWith(expect.objectContaining({ requestPermission: false }));
  expect(deps.playAudio).toHaveBeenCalledOnce();
  expect(deps.showToast).not.toHaveBeenCalled();

  deps.showSystemNotification.mock.calls[0][0].onPress();
  expect(deps.openTarget).toHaveBeenCalledWith(target);

  // Late async OS error triggers the toast fallback.
  deps.showSystemNotification.mock.calls[0][0].onError?.();
  expect(deps.showToast).toHaveBeenCalledWith(expect.objectContaining({ corner: "top-right" }));
  deps.showToast.mockClear();

  deps.showSystemNotification.mockResolvedValueOnce("notifications-denied");
  await alert();
  expect(deps.showToast).toHaveBeenCalledWith(expect.objectContaining({ corner: "top-right" }));

  deps.readSettings.mockResolvedValue(AlertSettingsSchema.parse({ backgroundSurface: "floating", floatingCorner: "system" }));
  deps.desktopPlatform.mockReturnValue("win32");
  deps.osPlatform.mockReturnValue("win32");
  await alert();
  expect(deps.showFloating).toHaveBeenCalledWith(expect.objectContaining({ corner: "bottom-right" }));

  expect(await runtime.testSystemNotification()).toEqual({ ok: true });
  expect(deps.showSystemNotification).toHaveBeenLastCalledWith(expect.objectContaining({ requestPermission: true }));
  deps.systemNotificationsSupported.mockReturnValueOnce(false);
  expect(await runtime.testSystemNotification()).toEqual({ ok: false, reason: "notifications-unsupported" });
});

it("elects before focused-agent suppression so subsequent identical alerts on another window neither duplicate nor drop", async () => {
  const election = createElection(() => Date.now());
  const wireElection = (id: string, targetDeps: AlertsRuntimeDeps) => {
    targetDeps.clientId = clientId(id);
    targetDeps.openPresence = (onAttached) => {
      const ac = new AbortController();
      election.attach(clientId(id), ac.signal);
      onAttached(id);
      return { ready: Promise.resolve(), release: () => ac.abort() };
    };
    targetDeps.reportClient = vi.fn(async (input) => { election.report(input); });
    targetDeps.electAlert = vi.fn(async (input) => election.elect(input));
  };

  const winA = fixture();
  const winB = fixture();
  wireElection("winA", winA.deps);
  wireElection("winB", winB.deps);
  winA.deps.isWindowFocused = vi.fn(() => true);
  winA.deps.isAgentFocused = vi.fn(() => true);
  winB.deps.isAgentFocused = vi.fn(() => false);
  winA.start();
  winB.start();
  winA.useWindow();
  await vi.advanceTimersByTimeAsync(100);

  // Event 1: winB calls first and loses; winA wins election (consuming the claim) and suppresses locally because agentFocused is true.
  await winB.alert({ notification: { title: "Agent", body: "Allow?", data: {} } });
  await winA.alert({ notification: { title: "Agent", body: "Allow?", data: {} } });
  expect(winA.deps.showToast).not.toHaveBeenCalled();
  expect(winB.deps.showToast).not.toHaveBeenCalled();

  // Focus switches to winB viewing another agent; Event 2 with identical content must alert only on winB.
  await vi.advanceTimersByTimeAsync(1_000);
  winA.deps.isWindowFocused = vi.fn(() => false);
  winA.deps.isAgentFocused = vi.fn(() => false);
  winB.deps.isWindowFocused = vi.fn(() => true);
  winB.useWindow();
  await vi.advanceTimersByTimeAsync(100);
  await winA.alert({ notification: { title: "Agent", body: "Allow?", data: {} } });
  await winB.alert({ notification: { title: "Agent", body: "Allow?", data: {} } });
  expect(winA.deps.showToast).not.toHaveBeenCalled();
  expect(winB.deps.showToast).toHaveBeenCalledOnce();
});

it("delegates agent event audio to Notification sounds when soundSource is notification-sounds and falls back for terminals or missing sounds", async () => {
  const { deps, start, alert, terminalAlert } = fixture({ title: "Agent" });
  const resolveNotificationSound = vi
    .fn<NonNullable<AlertsRuntimeDeps["resolveNotificationSound"]>>()
    .mockResolvedValueOnce({ status: "play", base64: "T0dH", mimeType: "audio/ogg" })
    .mockResolvedValueOnce({ status: "silent" })
    .mockResolvedValueOnce({ status: "fallback" });
  const withNs = { ...deps, resolveNotificationSound };
  withNs.readSettings.mockResolvedValue(AlertSettingsSchema.parse({ soundSource: "notification-sounds" }));
  const runtime = createAlertsRuntime(withNs);
  runtimes.push(runtime);
  runtime.setHosts([host]);

  // 1. Agent alert resolves via Notification sounds with projectId fetched even when projectRules is empty.
  await alert({ notification: { title: "Agent", body: "Allow?", data: { workspaceId: "w1" } } });
  expect(resolveNotificationSound).toHaveBeenNthCalledWith(1, {
    kind: "needsInput",
    provider: null,
    projectId: "p1",
  });
  expect(withNs.playAudio).toHaveBeenLastCalledWith({ base64: "T0dH", mimeType: "audio/ogg" });
  expect(withNs.loadSound).not.toHaveBeenCalled();

  // 2. Notification sounds returning silent skips audio while still showing the card.
  withNs.playAudio.mockClear();
  withNs.showToast.mockClear();
  await alert();
  expect(withNs.playAudio).not.toHaveBeenCalled();
  expect(withNs.showToast).toHaveBeenCalledOnce();

  // 3. Fallback plays Better alerts' own sound/chime (also covers terminal events).
  withNs.playAudio.mockClear();
  await terminalAlert("needs_input");
  expect(withNs.playAudio).toHaveBeenCalledOnce();

  // 4. testEventSound reports silencedBySource, notification-sounds, and player-error builtin fallback cleanly.
  resolveNotificationSound
    .mockResolvedValueOnce({ status: "silent" })
    .mockResolvedValueOnce({ status: "play", base64: "T0dH", mimeType: "audio/ogg" })
    .mockResolvedValueOnce({ status: "play", base64: "T0dH", mimeType: "audio/ogg" });
  expect(await runtime.testEventSound("needsInput", "", "notification-sounds")).toEqual({
    played: "none",
    fileError: null,
    playerError: null,
    silencedBySource: true,
  });
  expect(await runtime.testEventSound("needsInput", "", "notification-sounds")).toEqual({
    played: "notification-sounds",
    fileError: null,
    playerError: null,
  });
  withNs.playAudio.mockRejectedValueOnce(new Error("decode-failed"));
  expect(await runtime.testEventSound("needsInput", "", "notification-sounds")).toEqual({
    played: "builtin",
    fileError: null,
    playerError: "decode-failed",
  });

  // 5. notificationSoundsInfo falls back to empty when port is absent and returns port value when present.
  expect(await runtime.notificationSoundsInfo()).toMatchObject({ available: false, sounds: [] });
  const withInfo = createAlertsRuntime({
    ...deps,
    notificationSoundsInfo: vi.fn().mockResolvedValue({
      available: true,
      pluginInstalled: true,
      pluginEnabled: true,
      settingsFound: true,
      settingsEnabled: false,
      sounds: [{ name: "Ping", path: "ns:bundled:UI/Ping" }],
    }),
  });
  runtimes.push(withInfo);
  expect(await withInfo.notificationSoundsInfo({ includeSounds: false })).toMatchObject({
    available: true,
    pluginInstalled: true,
  });
});

it("resolves workspace-less agents by cwd and flags lookup failures so Notification sounds never bypasses muted projects", async () => {
  const projectsList = vi.fn().mockResolvedValue({
    projects: [
      { projectId: "proj-root", projectRootPath: "C:\\Work\\Mono" },
      { projectId: "proj-nested", projectRootPath: "C:\\Work\\Mono\\Packages\\App" },
      { projectId: "proj-posix", projectRootPath: "/srv/repo" },
    ],
  });

  // 1. Workspace-less Windows agent matches the longest project root case-insensitively and normalizes slashes.
  const nestedWin = fixture(
    { title: "Agent", provider: "claude", cwd: "c:/work/mono/packages/app/src" },
    { projects: { list: projectsList } },
  );
  const resolveWin = vi.fn<NonNullable<AlertsRuntimeDeps["resolveNotificationSound"]>>().mockResolvedValue({ status: "silent" });
  const winDeps = { ...nestedWin.deps, resolveNotificationSound: resolveWin };
  winDeps.readSettings.mockResolvedValue(AlertSettingsSchema.parse({ soundSource: "notification-sounds" }));
  const winRuntime = createAlertsRuntime(winDeps);
  runtimes.push(winRuntime);
  winRuntime.setHosts([host]);

  await nestedWin.alert();
  expect(resolveWin).toHaveBeenCalledWith({
    kind: "needsInput",
    provider: "claude",
    projectId: "proj-nested",
  });

  // 2. Workspace-less agent outside every known project succeeds with projectId: null (no lookup failure).
  const outside = fixture(
    { title: "Agent", provider: "claude", cwd: "/srv/repo-other/work" },
    { projects: { list: projectsList } },
  );
  const resolveOutside = vi
    .fn<NonNullable<AlertsRuntimeDeps["resolveNotificationSound"]>>()
    .mockResolvedValue({ status: "play", base64: "T0dH", mimeType: "audio/ogg" });
  const outsideDeps = { ...outside.deps, resolveNotificationSound: resolveOutside };
  outsideDeps.readSettings.mockResolvedValue(AlertSettingsSchema.parse({ soundSource: "notification-sounds" }));
  const outsideRuntime = createAlertsRuntime(outsideDeps);
  runtimes.push(outsideRuntime);
  outsideRuntime.setHosts([host]);

  await outside.alert();
  expect(resolveOutside).toHaveBeenCalledWith({
    kind: "needsInput",
    provider: "claude",
    projectId: null,
  });

  // 3. Failed workspace refresh sets projectLookupFailed: true instead of falling through with projectId: null.
  const failingWs = fixture(
    { title: "Agent", provider: "claude", cwd: "/srv/other", workspaceId: "w-broken" },
    {
      workspaces: { ref: () => ({ refresh: async () => { throw new Error("timeout"); } }) },
      projects: { list: projectsList },
    },
  );
  const resolveBrokenWs = vi.fn<NonNullable<AlertsRuntimeDeps["resolveNotificationSound"]>>().mockResolvedValue({ status: "silent" });
  const brokenWsDeps = { ...failingWs.deps, resolveNotificationSound: resolveBrokenWs };
  brokenWsDeps.readSettings.mockResolvedValue(AlertSettingsSchema.parse({ soundSource: "notification-sounds" }));
  const brokenWsRuntime = createAlertsRuntime(brokenWsDeps);
  runtimes.push(brokenWsRuntime);
  brokenWsRuntime.setHosts([host]);

  await failingWs.alert();
  expect(resolveBrokenWs).toHaveBeenCalledWith({
    kind: "needsInput",
    provider: "claude",
    projectId: null,
    projectLookupFailed: true,
  });

  // 4. Failed projects.list() for a workspace-less agent sets projectLookupFailed: true.
  const failingProjects = fixture(
    { title: "Agent", provider: "claude", cwd: "/srv/repo" },
    { projects: { list: vi.fn().mockRejectedValue(new Error("offline")) } },
  );
  const resolveBrokenProj = vi.fn<NonNullable<AlertsRuntimeDeps["resolveNotificationSound"]>>().mockResolvedValue({ status: "silent" });
  const brokenProjDeps = { ...failingProjects.deps, resolveNotificationSound: resolveBrokenProj };
  brokenProjDeps.readSettings.mockResolvedValue(AlertSettingsSchema.parse({ soundSource: "notification-sounds" }));
  const brokenProjRuntime = createAlertsRuntime(brokenProjDeps);
  runtimes.push(brokenProjRuntime);
  brokenProjRuntime.setHosts([host]);

  await failingProjects.alert();
  expect(resolveBrokenProj).toHaveBeenCalledWith({
    kind: "needsInput",
    provider: "claude",
    projectId: null,
    projectLookupFailed: true,
  });

  // 5. Missing agent snapshot (failed agentInfo) without workspaceId sets projectLookupFailed: true.
  const missingAgent = fixture(null);
  const resolveMissingAgent = vi.fn<NonNullable<AlertsRuntimeDeps["resolveNotificationSound"]>>().mockResolvedValue({ status: "silent" });
  const missingAgentDeps = { ...missingAgent.deps, resolveNotificationSound: resolveMissingAgent };
  missingAgentDeps.readSettings.mockResolvedValue(AlertSettingsSchema.parse({ soundSource: "notification-sounds" }));
  const missingAgentRuntime = createAlertsRuntime(missingAgentDeps);
  runtimes.push(missingAgentRuntime);
  missingAgentRuntime.setHosts([host]);

  await missingAgent.alert();
  expect(resolveMissingAgent).toHaveBeenCalledWith({
    kind: "needsInput",
    provider: null,
    projectId: null,
    projectLookupFailed: true,
  });

  // 6. Failed agentInfo still resolves projectId from event.workspaceId so Better alerts' own "off" project rule suppresses both sound and visual.
  const failedAgentWithWs = fixture(null);
  failedAgentWithWs.deps.readSettings.mockResolvedValue(
    AlertSettingsSchema.parse({
      soundSource: "better-alerts",
      projectRules: { p1: { name: "Repo", mode: "off", soundPaths: {} } },
    }),
  );
  failedAgentWithWs.start();
  await failedAgentWithWs.alert({ notification: { title: "Agent", body: "Allow?", data: { workspaceId: "w1" } } });
  expect(failedAgentWithWs.deps.playAudio).not.toHaveBeenCalled();
  expect(failedAgentWithWs.deps.showToast).not.toHaveBeenCalled();
  expect(failedAgentWithWs.deps.showFloating).not.toHaveBeenCalled();

  // 7. A valid workspace with projectId: null (standalone directory workspace in Paseo 0.22+) resolves without flagging a lookup failure.
  const projectlessWs = fixture(
    { title: "Agent", provider: "claude", cwd: "/srv/scratch", workspaceId: "w-dir" },
    { workspaces: { ref: () => ({ refresh: async () => ({ projectId: null }) }) } },
  );
  const resolveProjectless = vi
    .fn<NonNullable<AlertsRuntimeDeps["resolveNotificationSound"]>>()
    .mockResolvedValue({ status: "play", base64: "T0dH", mimeType: "audio/ogg" });
  const projectlessDeps = { ...projectlessWs.deps, resolveNotificationSound: resolveProjectless };
  projectlessDeps.readSettings.mockResolvedValue(AlertSettingsSchema.parse({ soundSource: "notification-sounds" }));
  const projectlessRuntime = createAlertsRuntime(projectlessDeps);
  runtimes.push(projectlessRuntime);
  projectlessRuntime.setHosts([host]);

  await projectlessWs.alert();
  expect(resolveProjectless).toHaveBeenCalledWith({
    kind: "needsInput",
    provider: "claude",
    projectId: null,
  });
});
