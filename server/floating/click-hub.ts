import type { FloatingClick } from "../../shared/contracts";
import type { ClientId, WindowHandle } from "../../shared/ids";
import type { FloatingDriver } from "./driver";

type Push = (click: FloatingClick) => Promise<void>;
type Route = FloatingClick & { clientId: ClientId };

export function createClickHub(driver: FloatingDriver) {
  const handles = new Map<ClientId, WindowHandle>();
  const streams = new Map<ClientId, { push: Push }>();
  const routes = new Map<string, Route>();
  let sequence = 0;

  driver.onClick((key) => {
    const route = routes.get(key);
    if (!route) return;
    const { clientId, cardId, target } = route;
    void streams.get(clientId)?.push({ cardId, target }).catch(() => {});
  });
  driver.onDismiss((key) => { routes.delete(key); });
  driver.onExit(() => { routes.clear(); });

  return {
    bindWindow(clientId: ClientId, hwnd: WindowHandle): void {
      handles.set(clientId, hwnd);
    },
    windowFor(clientId: ClientId): WindowHandle | undefined {
      return handles.get(clientId);
    },
    hasStream: (clientId: ClientId) => streams.has(clientId),
    attach(clientId: ClientId, push: Push, signal: AbortSignal) {
      if (signal.aborted) return;
      const stream = { push };
      streams.set(clientId, stream);
      signal.addEventListener("abort", () => {
        if (streams.get(clientId) !== stream) return;
        streams.delete(clientId);
        for (const [key, route] of routes) {
          if (route.clientId !== clientId) continue;
          routes.delete(key);
          driver.dismiss(key);
        }
      }, { once: true });
    },
    route(value: Route) {
      const key = "k" + ++sequence;
      routes.set(key, value);
      return key;
    },
    complete(key: string, shown: boolean): boolean {
      if (shown) return routes.has(key);
      routes.delete(key);
      return false;
    },
  };
}
