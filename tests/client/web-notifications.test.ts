import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AlertCard } from "../../shared/alerts";

vi.mock("react-native", () => ({ Platform: { OS: "web" } }));

import { showSystemNotification, SYSTEM_NOTIFICATION_SETTLE_MS } from "../../client/web";

const sampleCard: AlertCard = {
  id: "card-1",
  kind: "question",
  badge: "Question",
  title: "Agent",
  body: "Which target?",
  hostLabel: "mac-mini",
  target: null,
};

interface MockNotificationInstance {
  title: string;
  options?: { body?: string; silent?: boolean; tag?: string };
  onclick: (() => void) | null;
  onshow: (() => void) | null;
  onerror: (() => void) | null;
  close: ReturnType<typeof vi.fn>;
}

function installNotificationMock(permission: string, requestPermission = vi.fn(async () => "granted")) {
  const instances: MockNotificationInstance[] = [];
  class MockNotification {
    static permission = permission;
    static requestPermission = requestPermission;
    onclick: (() => void) | null = null;
    onshow: (() => void) | null = null;
    onerror: (() => void) | null = null;
    close = vi.fn();
    constructor(
      public title: string,
      public options?: { body?: string; silent?: boolean; tag?: string },
    ) {
      instances.push(this);
    }
  }
  vi.stubGlobal("Notification", MockNotification);
  vi.stubGlobal("window", { focus: vi.fn() });
  return { instances, requestPermission, MockNotification };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("showSystemNotification", () => {
  it("does not prompt in background when permission is default, avoiding delivery stalls", async () => {
    const requestPermission = vi.fn(() => new Promise<string>(() => {}));
    const { instances } = installNotificationMock("default", requestPermission);

    const failure = await showSystemNotification({
      card: sampleCard,
      onPress: vi.fn(),
      requestPermission: false,
    });
    expect(failure).toBe("notifications-denied");
    expect(requestPermission).not.toHaveBeenCalled();
    expect(instances).toHaveLength(0);
  });

  it("aborts an in-flight permission prompt on disposal without creating a stale notification", async () => {
    let resolvePrompt!: (value: string) => void;
    const requestPermission = vi.fn(() => new Promise<string>((resolve) => { resolvePrompt = resolve; }));
    const { instances } = installNotificationMock("default", requestPermission);
    const controller = new AbortController();

    const pending = showSystemNotification({
      card: sampleCard,
      onPress: vi.fn(),
      requestPermission: true,
      signal: controller.signal,
    });
    expect(requestPermission).toHaveBeenCalledOnce();

    controller.abort();
    expect(await pending).toBe("notifications-failed");

    resolvePrompt("granted");
    await Promise.resolve();
    expect(instances).toHaveLength(0);
  });

  it("reports failure when notification.onerror fires synchronously or asynchronously, and invokes onError after settle", async () => {
    const { instances } = installNotificationMock("granted");

    // Fast onerror within the settle window returns notifications-failed immediately.
    const fastFail = showSystemNotification({ card: sampleCard, onPress: vi.fn() });
    await Promise.resolve();
    expect(instances).toHaveLength(1);
    expect(instances[0].options).toMatchObject({ silent: true, tag: "card-1" });
    instances[0].onerror?.();
    expect(await fastFail).toBe("notifications-failed");

    // Fast onshow settles immediately as null.
    const shown = showSystemNotification({ card: sampleCard, onPress: vi.fn() });
    await Promise.resolve();
    instances[1].onshow?.();
    expect(await shown).toBeNull();

    // Late onerror after the settle window invokes onError fallback.
    const onError = vi.fn();
    const lateFail = showSystemNotification({ card: sampleCard, onPress: vi.fn(), onError });
    await vi.advanceTimersByTimeAsync(SYSTEM_NOTIFICATION_SETTLE_MS);
    expect(await lateFail).toBeNull();
    instances[2].onerror?.();
    expect(onError).toHaveBeenCalledOnce();
  });
});
