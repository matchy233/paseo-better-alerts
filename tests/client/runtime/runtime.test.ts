import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ATTENTION_EVENT, TERMINAL_ATTENTION_EVENT } from "../../../client/runtime/attention";
import type { FloatingFailure } from "../../../shared/contracts";
import type { AttentionApi, AttentionObserver } from "../../../client/runtime/observer";
import { claimLocalWindow, type LocalClaimPort } from "../../../client/runtime/local-claim";
import { createAlertsRuntime, USE_REPORT_INTERVAL_MS, type AlertsRuntime, type AlertsRuntimeDeps } from "../../../client/runtime/runtime";
import { AlertSettingsSchema } from "../../../shared/settings";
import { agentId, clientId, hostId, workspaceId } from "../../ids";

const host = { hostId: hostId("server"), label: "Test", status: "online" };
const target = { type: "agent" as const, hostId: hostId("server"), agentId: agentId("agent"), workspaceId: null };
const theme = {
  surface1: "#111111", border: "#333333", foreground: "#eeeeee", foregroundMuted: "#aaaaaa",
  statusSuccess: "#44cc66", statusWarning: "#ffaa11", statusDanger: "#cc4444",
};
const goodSound = { ok: true, base64: "AA==", mimeType: "audio/mpeg" } as const;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

const runtimes: AlertsRuntime[] = [];
function fixture() {
  let observer: AttentionObserver | undefined;
  const refresh = vi.fn<() => Promise<unknown>>().mockResolvedValue(undefined);
  const api: AttentionApi = {
    agents: { ref: () => ({ refresh, current: () => ({ title: "Agent" }) }) },
    workspaces: { ref: () => ({ refresh: async () => ({ projectId: "p1" }) }) },
    observeEvents: () => ({
      subscribe(next) { observer = next; return () => {}; },
      release: async () => {},
    }),
  };
  const callbacks: { click: Parameters<AlertsRuntimeDeps["openClickStream"]>[0]; closed: () => void }[] = [];
  const release = vi.fn();
  const presence: { attached: (key: string | null) => void; closed: () => void }[] = [];
  const presenceRelease = vi.fn();
  const useListeners: (() => void)[] = [];
  const removeUse = vi.fn();
  const deps = {
    clientId: clientId("test"), resolveApi: vi.fn(() => api),
    readSettings: vi.fn<AlertsRuntimeDeps["readSettings"]>().mockResolvedValue(AlertSettingsSchema.parse({})),
    loadSound: vi.fn<AlertsRuntimeDeps["loadSound"]>().mockResolvedValue(goodSound),
    playAudio: vi.fn<AlertsRuntimeDeps["playAudio"]>().mockResolvedValue(undefined),
    listSystemSounds: vi.fn<AlertsRuntimeDeps["listSystemSounds"]>().mockResolvedValue([]),
    claimWindow: vi.fn<AlertsRuntimeDeps["claimWindow"]>().mockResolvedValue({ ok: true }),
    showFloating: vi.fn<AlertsRuntimeDeps["showFloating"]>().mockResolvedValue({ ok: true }),
    openClickStream: vi.fn<AlertsRuntimeDeps["openClickStream"]>((click, closed) => {
      callbacks.push({ click, closed });
      return { ready: Promise.resolve(), release };
    }),
    desktopPlatform: vi.fn<AlertsRuntimeDeps["desktopPlatform"]>().mockReturnValue(null),
    isWindowFocused: vi.fn(() => false), isAgentFocused: vi.fn(() => false),
    theme: vi.fn<AlertsRuntimeDeps["theme"]>().mockReturnValue(theme),
    hostFontFamily: vi.fn<AlertsRuntimeDeps["hostFontFamily"]>().mockReturnValue(null),
    showToast: vi.fn<AlertsRuntimeDeps["showToast"]>().mockReturnValue(true),
    openTarget: vi.fn(),
    openPresence: vi.fn<AlertsRuntimeDeps["openPresence"]>((attached, closed) => {
      presence.push({ attached, closed });
      return { ready: Promise.resolve(), release: presenceRelease };
    }),
    reportClient: vi.fn<AlertsRuntimeDeps["reportClient"]>().mockResolvedValue(undefined),
    electAlert: vi.fn<AlertsRuntimeDeps["electAlert"]>().mockResolvedValue(true),
    onWindowUse: vi.fn<AlertsRuntimeDeps["onWindowUse"]>((listener) => {
      useListeners.push(listener);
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
  function alert() {
    observer?.update({ type: ATTENTION_EVENT, payload: { agentId: "agent", reason: "permission", timestamp: String(++turn) } });
    return vi.advanceTimersByTimeAsync(0);
  }
  function terminalAlert(reason: "needs_input" | "finished", patch: object = {}) {
    observer?.update({
      type: TERMINAL_ATTENTION_EVENT,
      payload: { terminalId: "t1", cwd: "/repo", workspaceId: "w1", reason, title: "x", body: "build", ...patch },
    });
    return vi.advanceTimersByTimeAsync(0);
  }
  return { deps, start, alert, terminalAlert, refresh, callbacks, release, presence, presenceRelease, useListeners, removeUse };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.dispose();
  vi.useRealTimers();
});

it("delivers nothing with unreadable or muted settings", async () => {
  const { deps, start, alert } = fixture();
  deps.readSettings.mockResolvedValueOnce(null).mockResolvedValueOnce(AlertSettingsSchema.parse({ muted: true }));
  start();
  await alert();
  await alert();
  expect(deps.showToast).not.toHaveBeenCalled();
  expect(deps.showFloating).not.toHaveBeenCalled();
  expect(deps.playAudio).not.toHaveBeenCalled();
});

it("keeps sound and visual delivery independent", async () => {
  const { deps, start, alert } = fixture();
  start();
  deps.showToast.mockImplementationOnce(() => { throw new Error("surface"); });
  await alert();
  expect(deps.playAudio).toHaveBeenCalledOnce();
  deps.playAudio.mockRejectedValueOnce(new Error("player"));
  await alert();
  expect(deps.showToast).toHaveBeenCalledTimes(2);
});

it("opens a toast target only while its runtime is active", async () => {
  const { deps, start, alert } = fixture();
  const runtime = start();
  await alert();
  const [delivered] = deps.showToast.mock.calls[0];
  delivered.onPress();
  expect(await runtime.testToast()).toEqual({ ok: true });
  deps.showToast.mock.calls[1][0].onPress();
  runtime.dispose();
  delivered.onPress();
  expect(deps.openTarget.mock.calls).toEqual([[target]]);
});

it.each([true, false])("awaits the click stream before a card (ready: %s)", async (accepted) => {
  const { deps, start, alert, release } = fixture();
  deps.desktopPlatform.mockReturnValue("win32");
  const ready = deferred<void>();
  deps.openClickStream.mockReturnValueOnce({ ready: ready.promise, release });
  start();
  await alert();
  expect(deps.showFloating).not.toHaveBeenCalled();
  expect(deps.claimWindow).not.toHaveBeenCalled();
  if (accepted) ready.resolve();
  else ready.reject(new Error("refused"));
  await vi.advanceTimersByTimeAsync(0);
  expect(deps.showFloating).toHaveBeenCalledTimes(accepted ? 1 : 0);
  expect(deps.showToast).toHaveBeenCalledTimes(accepted ? 0 : 1);
  if (!accepted) expect(release).toHaveBeenCalledOnce();
});

it("makes one stream and claim for simultaneous alerts", async () => {
  const { deps, start, alert, release } = fixture();
  deps.desktopPlatform.mockReturnValue("win32");
  const ready = deferred<void>();
  deps.openClickStream.mockReturnValueOnce({ ready: ready.promise, release });
  start();
  await alert();
  await alert();
  ready.resolve();
  await vi.advanceTimersByTimeAsync(0);
  expect(deps.openClickStream).toHaveBeenCalledOnce();
  expect(deps.claimWindow).toHaveBeenCalledOnce();
  expect(deps.showFloating).toHaveBeenCalledTimes(2);
});

it("falls back after helper failure and retries floating on the next alert", async () => {
  const { deps, start, alert } = fixture();
  deps.desktopPlatform.mockReturnValue("win32");
  deps.showFloating.mockResolvedValueOnce({ ok: false, reason: "helper-failed" });
  start();
  await alert();
  await alert();
  expect(deps.showFloating).toHaveBeenCalledTimes(2);
  expect(deps.showToast).toHaveBeenCalledOnce();
  expect(deps.claimWindow).toHaveBeenCalledOnce();
});

it("falls back after an RPC rejection and retries on the next alert", async () => {
  const { deps, start, alert } = fixture();
  deps.desktopPlatform.mockReturnValue("win32");
  deps.showFloating.mockRejectedValueOnce(new Error("RPC disconnected"));
  start();
  await alert();
  await alert();
  expect(deps.showFloating).toHaveBeenCalledTimes(2);
  expect(deps.showToast).toHaveBeenCalledOnce();
});

it("drops a floating acknowledgement that arrives after disposal", async () => {
  const { deps, start, alert } = fixture();
  deps.desktopPlatform.mockReturnValue("win32");
  const show = deferred<{ ok: false; reason: "no-window" }>();
  deps.showFloating.mockReturnValueOnce(show.promise);
  const runtime = start();
  await alert();
  expect(deps.showFloating).toHaveBeenCalledOnce();
  runtime.dispose();
  show.resolve({ ok: false, reason: "no-window" });
  await vi.advanceTimersByTimeAsync(0);
  expect(deps.showToast).not.toHaveBeenCalled();
});

it("reopens after a closed stream and navigates only for clicks with a target", async () => {
  const { deps, start, alert, callbacks } = fixture();
  deps.desktopPlatform.mockReturnValue("win32");
  start();
  await alert();
  callbacks[0].closed();
  await alert();
  expect(deps.openClickStream).toHaveBeenCalledTimes(2);
  expect(deps.claimWindow).toHaveBeenCalledTimes(2);
  callbacks[0].click({ cardId: "stale", target });
  callbacks[1].click({ cardId: "sample", target: null });
  callbacks[1].click({ cardId: "current", target });
  expect(deps.openTarget.mock.calls).toEqual([[target]]);
});

it("claims again after an alert gets no-window", async () => {
  const { deps, start, alert } = fixture();
  deps.desktopPlatform.mockReturnValue("win32");
  deps.showFloating.mockResolvedValueOnce({ ok: false, reason: "no-window" });
  start();
  await alert();
  await alert();
  expect(deps.claimWindow).toHaveBeenCalledTimes(2);
  expect(deps.openClickStream).toHaveBeenCalledOnce();
  expect(deps.showToast).toHaveBeenCalledOnce();
});

it.each(["no-window", "no-click-stream"] as const)("a second floating test recovers from %s", async (reason) => {
  const { deps, start } = fixture();
  deps.desktopPlatform.mockReturnValue("win32");
  deps.showFloating.mockResolvedValueOnce({ ok: false, reason });
  const runtime = start();
  expect(await runtime.testFloating()).toEqual({ ok: false, reason });
  expect(await runtime.testFloating()).toEqual({ ok: true });
  expect(deps.claimWindow).toHaveBeenCalledTimes(2);
  expect(deps.openClickStream).toHaveBeenCalledTimes(reason === "no-window" ? 1 : 2);
  expect(deps.showToast).not.toHaveBeenCalled();
});

it("stops visual delivery after disposal while awaiting an agent title", async () => {
  const { deps, start, alert, refresh } = fixture();
  deps.desktopPlatform.mockReturnValue("win32");
  const title = deferred<unknown>();
  refresh.mockReturnValueOnce(title.promise);
  const runtime = start();
  await alert();
  expect(refresh).toHaveBeenCalledOnce();
  runtime.dispose();
  title.resolve(null);
  await vi.advanceTimersByTimeAsync(0);
  expect(deps.showToast).not.toHaveBeenCalled();
  expect(deps.showFloating).not.toHaveBeenCalled();
});

it("does not play a custom file resolved after disposal", async () => {
  const { deps, start } = fixture();
  const file = deferred<typeof goodSound>();
  deps.loadSound.mockReturnValueOnce(file.promise);
  const runtime = start();
  const sound = runtime.testSound("error", "path.wav");
  runtime.dispose();
  file.resolve(goodSound);
  expect(await sound).toEqual({ played: "none", fileError: null, playerError: null });
  expect(deps.playAudio).not.toHaveBeenCalled();
});

it.each([null, "win32"])("does not claim with floating unavailable or disabled (%s)", async (platform) => {
  const { deps, start, alert } = fixture();
  deps.desktopPlatform.mockReturnValue(platform);
  deps.readSettings.mockResolvedValue(AlertSettingsSchema.parse({ floatingEnabled: platform === null }));
  start();
  await alert();
  expect(deps.showToast).toHaveBeenCalledOnce();
  expect(deps.openClickStream).not.toHaveBeenCalled();
  expect(deps.claimWindow).not.toHaveBeenCalled();
});

it("polls connection identity every five seconds and stops after disposal", async () => {
  const { deps, start } = fixture();
  const runtime = start();
  deps.resolveApi.mockClear();
  await vi.advanceTimersByTimeAsync(4999);
  expect(deps.resolveApi).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(deps.resolveApi).toHaveBeenCalledOnce();
  runtime.dispose();
  await vi.advanceTimersByTimeAsync(10000);
  expect(deps.resolveApi).toHaveBeenCalledOnce();
});

it("reports built-in, custom, file and player outcomes", async () => {
  const { deps, start } = fixture();
  const runtime = start();
  expect(await runtime.testSound("completion", "")).toEqual({ played: "builtin", fileError: null, playerError: null });
  expect(await runtime.testSound("completion", "song.mp3")).toEqual({ played: "custom", fileError: null, playerError: null });
  expect(deps.playAudio.mock.calls[1]).toEqual([{ base64: "AA==", mimeType: "audio/mpeg" }]);
  deps.loadSound.mockResolvedValueOnce({ ok: false, error: "not-found" });
  expect(await runtime.testSound("error", "missing.wav")).toEqual({ played: "builtin", fileError: "not-found", playerError: null });
  deps.playAudio.mockRejectedValueOnce(new Error("custom player"));
  expect(await runtime.testSound("error", "song.mp3")).toEqual({ played: "builtin", fileError: null, playerError: "custom player" });
  deps.playAudio.mockRejectedValue(new Error("player"));
  expect(await runtime.testSound("error", "song.mp3")).toEqual({ played: "none", fileError: null, playerError: "player" });
});

it("reports test toast and floating failures with their reason", async () => {
  const { deps, start } = fixture();
  const runtime = start();
  expect(await runtime.testFloating()).toEqual({ ok: false, reason: "unsupported-platform" });
  deps.desktopPlatform.mockReturnValue("win32");
  deps.theme.mockReturnValue(null);
  expect(await runtime.testToast()).toEqual({ ok: false, reason: "no-theme" });
  expect(await runtime.testFloating()).toEqual({ ok: false, reason: "no-theme" });
  deps.theme.mockReturnValue(theme);
  deps.showToast.mockReturnValueOnce(false);
  expect(await runtime.testToast()).toEqual({ ok: false, reason: "no-toast-surface" });
  expect(await runtime.testToast()).toEqual({ ok: true });
  const reason: FloatingFailure = "helper-failed";
  deps.claimWindow.mockResolvedValueOnce({ ok: false, reason });
  expect(await runtime.testFloating()).toEqual({ ok: false, reason });
  deps.showFloating.mockResolvedValueOnce({ ok: false, reason: "helper-failed" });
  expect(await runtime.testFloating()).toEqual({ ok: false, reason: "helper-failed" });
});

it("builds test cards from the stored settings", async () => {
  const { deps, start } = fixture();
  deps.desktopPlatform.mockReturnValue("win32");
  deps.readSettings.mockResolvedValue(AlertSettingsSchema.parse({ floatingCorner: "top-right", autoDismissSeconds: 30, maxStackedCards: 1 }));
  const runtime = start();
  await runtime.testToast();
  await runtime.testFloating();
  expect(deps.showToast.mock.calls[0][0]).toMatchObject({ corner: "top-right", durationMs: 30000, maxCards: 1 });
  expect(deps.showFloating.mock.calls[0][0]).toMatchObject({ corner: "top-right", durationMs: 30000, maxCards: 1 });
});

it.each([null, "throws"])("falls back to default presentation when settings are unreadable (%s)", async (mode) => {
  const { deps, start } = fixture();
  deps.desktopPlatform.mockReturnValue("win32");
  if (mode) deps.readSettings.mockRejectedValue(new Error("read")); else deps.readSettings.mockResolvedValue(null);
  const runtime = start();
  const defaults = AlertSettingsSchema.parse({});
  const expected = { corner: defaults.floatingCorner, durationMs: defaults.autoDismissSeconds * 1000, maxCards: defaults.maxStackedCards };
  expect(await runtime.testToast()).toEqual({ ok: true });
  expect(await runtime.testFloating()).toEqual({ ok: true });
  expect(deps.showToast.mock.calls[0][0]).toMatchObject(expected);
  expect(deps.showFloating.mock.calls[0][0]).toMatchObject(expected);
});

it("shows no test card when disposed while reading settings", async () => {
  const { deps, start } = fixture();
  deps.desktopPlatform.mockReturnValue("win32");
  const runtime = start();
  const read = deferred<ReturnType<typeof AlertSettingsSchema.parse>>();
  deps.readSettings.mockReturnValue(read.promise);
  const toast = runtime.testToast();
  const floating = runtime.testFloating();
  runtime.dispose();
  read.resolve(AlertSettingsSchema.parse({}));
  expect(await toast).toEqual({ ok: false, reason: "no-toast-surface" });
  expect(await floating).toEqual({ ok: false, reason: "helper-failed" });
  expect(deps.showToast).not.toHaveBeenCalled();
  expect(deps.showFloating).not.toHaveBeenCalled();
});

const workspaceTarget = { type: "workspace" as const, hostId: hostId("server"), workspaceId: workspaceId("w1") };

it("alerts for a terminal that needs input without looking at agents", async () => {
  const { deps, start, terminalAlert, refresh } = fixture();
  deps.isAgentFocused.mockReturnValue(true);
  deps.isWindowFocused.mockReturnValue(true);
  start();
  await terminalAlert("needs_input");
  expect(deps.playAudio).toHaveBeenCalledOnce();
  expect(deps.playAudio.mock.calls[0][0].mimeType).toBe("audio/wav");
  const [request] = deps.showToast.mock.calls[0];
  expect(request.card).toMatchObject({ kind: "terminalNeedsInput", title: "build", body: "/repo", target: workspaceTarget });
  expect(deps.isAgentFocused).not.toHaveBeenCalled();
  expect(refresh).not.toHaveBeenCalled();
  request.onPress();
  expect(deps.openTarget).toHaveBeenCalledWith(workspaceTarget);
});

it("plays a custom sound for terminal alerts and respects their switches", async () => {
  const { deps, start, terminalAlert } = fixture();
  const settings = AlertSettingsSchema.parse({ events: { terminalNeedsInput: { soundPath: "t.mp3" } } });
  deps.readSettings.mockResolvedValue(settings);
  start();
  await terminalAlert("needs_input");
  expect(deps.loadSound).toHaveBeenCalledWith("t.mp3");
  await terminalAlert("finished");
  expect(deps.showToast).toHaveBeenCalledOnce();
  deps.readSettings.mockResolvedValue(AlertSettingsSchema.parse({ events: { terminalFinished: { enabled: true } } }));
  await terminalAlert("finished");
  expect(deps.showToast).toHaveBeenCalledTimes(2);
  expect(deps.showToast.mock.calls[1][0].card.kind).toBe("terminalFinished");
  deps.readSettings.mockResolvedValue(AlertSettingsSchema.parse({ muted: true }));
  await terminalAlert("needs_input");
  expect(deps.showToast).toHaveBeenCalledTimes(2);
});

it("shows a terminal card without a workspace that opens nothing", async () => {
  const { deps, start, terminalAlert } = fixture();
  start();
  await terminalAlert("needs_input", { workspaceId: undefined });
  const [request] = deps.showToast.mock.calls[0];
  expect(request.card.target).toBeNull();
  request.onPress();
  expect(deps.openTarget).not.toHaveBeenCalled();
});

it("opens the workspace of a floating click", async () => {
  const { deps, start, callbacks } = fixture();
  deps.desktopPlatform.mockReturnValue("win32");
  start();
  await vi.advanceTimersByTimeAsync(0);
  callbacks[0].click({ cardId: "c", target: workspaceTarget });
  expect(deps.openTarget).toHaveBeenCalledWith(workspaceTarget);
});

const offline = { hostId: hostId("off"), label: "Off", status: "offline" };

it("opens presence at construction and reports on each presence event", async () => {
  const { deps, start, presence } = fixture();
  deps.isWindowFocused.mockReturnValue(true);
  const runtime = start();
  expect(deps.openPresence).toHaveBeenCalledOnce();
  expect(deps.reportClient).toHaveBeenCalledTimes(1);
  deps.reportClient.mockClear();
  runtime.setHosts([host, offline]);
  expect(deps.reportClient).not.toHaveBeenCalled();
  presence[0].attached(null);
  expect(deps.reportClient).toHaveBeenLastCalledWith({ clientId: "test", used: false, hostIds: ["server"] });
});

it("reports use only when the user acts on the window, at most once per interval", async () => {
  const { deps, start, useListeners } = fixture();
  deps.isWindowFocused.mockReturnValue(true);
  start();
  expect(deps.reportClient.mock.calls.map(([input]) => input.used)).toEqual([false]);
  deps.reportClient.mockClear();
  useListeners[0]();
  useListeners[0]();
  useListeners[0]();
  expect(deps.reportClient.mock.calls).toEqual([[{ clientId: "test", used: true, hostIds: ["server"] }]]);
  await vi.advanceTimersByTimeAsync(USE_REPORT_INTERVAL_MS);
  expect(deps.reportClient.mock.calls.map(([input]) => input.used)).toEqual([true, true]);
  await vi.advanceTimersByTimeAsync(USE_REPORT_INTERVAL_MS * 3);
  expect(deps.reportClient).toHaveBeenCalledTimes(2);
  useListeners[0]();
  expect(deps.reportClient).toHaveBeenCalledTimes(3);
});

it("reports when the set of online hosts changes and when the window is used", () => {
  const { deps, start, useListeners } = fixture();
  const runtime = start();
  deps.reportClient.mockClear();
  runtime.setHosts([host]);
  runtime.setHosts([host, offline]);
  expect(deps.reportClient).not.toHaveBeenCalled();
  runtime.setHosts([host, { ...offline, status: "online" }]);
  expect(deps.reportClient).toHaveBeenCalledTimes(1);
  expect(deps.reportClient.mock.calls[0][0].hostIds).toEqual(["server", "off"]);
  useListeners[0]();
  expect(deps.reportClient).toHaveBeenCalledTimes(2);
});

it("survives a rejected report", async () => {
  const { deps, start, presence } = fixture();
  deps.reportClient.mockRejectedValueOnce(new Error("away"));
  start();
  await vi.advanceTimersByTimeAsync(0);
  presence[0].attached(null);
  expect(deps.reportClient).toHaveBeenCalledTimes(2);
});

it("stays silent when another client is chosen and asks with its own ids", async () => {
  const { deps, start, alert } = fixture();
  deps.electAlert.mockResolvedValue(false);
  start();
  await alert();
  expect(deps.electAlert).toHaveBeenCalledWith({ clientId: "test", hostId: "server" });
  expect(deps.playAudio).not.toHaveBeenCalled();
  expect(deps.showToast).not.toHaveBeenCalled();
  expect(deps.showFloating).not.toHaveBeenCalled();
});

it("alerts when chosen or when the ask fails", async () => {
  const { deps, start, alert } = fixture();
  start();
  await alert();
  deps.electAlert.mockRejectedValue(new Error("away"));
  await alert();
  expect(deps.showToast).toHaveBeenCalledTimes(2);
  expect(deps.playAudio).toHaveBeenCalledTimes(2);
});

it("does not ask when nothing would be shown, and tests never ask", async () => {
  const { deps, start, alert } = fixture();
  deps.readSettings.mockResolvedValue(AlertSettingsSchema.parse({ muted: true }));
  const runtime = start();
  await alert();
  deps.readSettings.mockResolvedValue(AlertSettingsSchema.parse({}));
  deps.isWindowFocused.mockReturnValue(true);
  deps.isAgentFocused.mockReturnValue(true);
  await alert();
  expect(deps.electAlert).not.toHaveBeenCalled();
  await runtime.testSound("error", "");
  await runtime.testToast();
  await runtime.testFloating();
  expect(deps.electAlert).not.toHaveBeenCalled();
});

it.each(["closed", "throws", "rejects"])("opens a new presence stream on the next tick when it %s", async (how) => {
  const { deps, start, presence, presenceRelease } = fixture();
  if (how === "throws") deps.openPresence.mockImplementationOnce(() => { throw new Error("no"); });
  if (how === "rejects") {
    deps.openPresence.mockImplementationOnce(() => ({ ready: Promise.reject(new Error("no")), release: presenceRelease }));
  }
  start();
  await vi.advanceTimersByTimeAsync(0);
  if (how === "closed") presence[0].closed();
  expect(deps.openPresence).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(5000);
  expect(deps.openPresence).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(10000);
  expect(deps.openPresence).toHaveBeenCalledTimes(2);
});

it("drops a pending use report on dispose", async () => {
  const { deps, start, useListeners } = fixture();
  const runtime = start();
  useListeners[0]();
  useListeners[0]();
  deps.reportClient.mockClear();
  runtime.dispose();
  await vi.advanceTimersByTimeAsync(USE_REPORT_INTERVAL_MS * 2);
  expect(deps.reportClient).not.toHaveBeenCalled();
});

it("releases presence and the use listener on dispose and then does nothing", async () => {
  const { deps, start, presence, presenceRelease, removeUse, useListeners } = fixture();
  const runtime = start();
  runtime.dispose();
  expect(presenceRelease).toHaveBeenCalledOnce();
  expect(removeUse).toHaveBeenCalledOnce();
  deps.reportClient.mockClear();
  presence[0].attached(null);
  useListeners[0]();
  await vi.advanceTimersByTimeAsync(10000);
  expect(deps.reportClient).not.toHaveBeenCalled();
  expect(deps.openPresence).toHaveBeenCalledOnce();
});

it("prefers custom fontFamily and falls back to the host font on toast and floating cards", async () => {
  const { deps, start } = fixture();
  deps.desktopPlatform.mockReturnValue("win32");
  deps.hostFontFamily.mockReturnValue('"Inter", sans-serif');
  const runtime = start();
  await runtime.testToast();
  expect(deps.showToast).toHaveBeenLastCalledWith(expect.objectContaining({ fontFamily: '"Inter", sans-serif' }));
  deps.readSettings.mockResolvedValue(AlertSettingsSchema.parse({ fontFamily: "  Sarasa UI SC  " }));
  await runtime.testFloating();
  expect(deps.showFloating).toHaveBeenLastCalledWith(expect.objectContaining({ fontFamily: '"Sarasa UI SC", "Inter", sans-serif' }));
  deps.hostFontFamily.mockReturnValue(null);
  await runtime.testToast();
  expect(deps.showToast).toHaveBeenLastCalledWith(expect.objectContaining({ fontFamily: '"Sarasa UI SC"' }));
  deps.readSettings.mockResolvedValue(
    AlertSettingsSchema.parse({ fontFamily: 'inherit, M PLUS 1p, "Foo\'s Font", "Noto Sans, CJK", Segoe UI,' }),
  );
  await runtime.testToast();
  expect(deps.showToast).toHaveBeenLastCalledWith(
    expect.objectContaining({ fontFamily: '"M PLUS 1p", "Foo\'s Font", "Noto Sans, CJK", "Segoe UI"' }),
  );
  deps.readSettings.mockResolvedValue(AlertSettingsSchema.parse({ fontFamily: '"Inter, Segoe UI' }));
  await runtime.testToast();
  expect(deps.showToast).toHaveBeenLastCalledWith(expect.objectContaining({ fontFamily: '"Segoe UI"' }));
});

it.each(["win32", "darwin"])("uses floating cards on a %s desktop", async (platform) => {
  const { deps, start, alert } = fixture();
  deps.desktopPlatform.mockReturnValue(platform);
  deps.readSettings.mockResolvedValue(AlertSettingsSchema.parse({ floatingEnabled: true }));
  const runtime = start();
  await vi.advanceTimersByTimeAsync(0);
  expect(deps.claimWindow).toHaveBeenCalledOnce();
  await alert();
  expect(deps.showFloating).toHaveBeenCalledOnce();
  expect(deps.showToast).not.toHaveBeenCalled();
  expect(await runtime.testFloating()).toEqual({ ok: true });
});

it.each([null, "linux"])("keeps alerts in the app on a %s desktop", async (platform) => {
  const { deps, start, alert } = fixture();
  deps.desktopPlatform.mockReturnValue(platform);
  deps.readSettings.mockResolvedValue(AlertSettingsSchema.parse({ floatingEnabled: true }));
  const runtime = start();
  await alert();
  expect(deps.claimWindow).not.toHaveBeenCalled();
  expect(deps.showFloating).not.toHaveBeenCalled();
  expect(deps.showToast).toHaveBeenCalledOnce();
  expect(await runtime.testFloating()).toEqual({ ok: false, reason: "unsupported-platform" });
});

it("offers the system sounds of its host", async () => {
  const { deps, start } = fixture();
  const sounds = [{ name: "Glass", path: "/System/Library/Sounds/Glass.aiff" }];
  deps.listSystemSounds.mockResolvedValueOnce(sounds);
  expect(await start().listSystemSounds()).toEqual(sounds);
});

function macClaim(own: string | null, daemon: string | null): AlertsRuntimeDeps["claimWindow"] {
  const port: LocalClaimPort = {
    desktopPlatform: () => "darwin",
    desktopDaemonId: async () => own,
    serverDaemonId: async () => daemon,
    claim: async () => ({ ok: true }),
  };
  return () => claimLocalWindow(port);
}

it("shows a macOS card on the peer window whose daemon is on this machine, not on the daemon of another Mac", async () => {
  const { deps, start, alert } = fixture();
  deps.desktopPlatform.mockReturnValue("darwin");
  deps.claimWindow.mockImplementation(macClaim("srv_a", "srv_b"));
  const peer = { showFloating: vi.fn().mockResolvedValue(null) };
  deps.floatingPeers.mockReturnValue([peer]);
  start();
  await alert();
  expect(deps.showFloating).not.toHaveBeenCalled();
  expect(peer.showFloating).toHaveBeenCalledOnce();
  expect(deps.showToast).not.toHaveBeenCalled();
});

it("falls back to the in-app card when no window's daemon is on this machine", async () => {
  const { deps, start, alert } = fixture();
  deps.desktopPlatform.mockReturnValue("darwin");
  deps.claimWindow.mockImplementation(macClaim("srv_a", "srv_b"));
  const peer = { showFloating: vi.fn().mockResolvedValue("no-window") };
  deps.floatingPeers.mockReturnValue([peer]);
  start();
  await alert();
  expect(deps.showFloating).not.toHaveBeenCalled();
  expect(deps.showToast).toHaveBeenCalledOnce();
});
