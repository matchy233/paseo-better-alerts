import type { FloatingClick } from "../../shared/contracts";
import type { FloatingDriver } from "./driver";

type Push = (click: FloatingClick) => Promise<void>;
type Route = FloatingClick & { clientId: string };

export function createClickHub(driver: FloatingDriver) {
  const handles = new Map<string, string>();
  const streams = new Map<string, { push: Push }>();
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
    bindWindow(clientId: string, hwnd: string): void {
      handles.set(clientId, hwnd);
    },
    windowFor(clientId: string): string | undefined {
      return handles.get(clientId);
    },
    hasStream: (clientId: string) => streams.has(clientId),
    attach(clientId: string, push: Push, signal: AbortSignal) {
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
