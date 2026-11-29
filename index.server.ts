import type { PluginServerContext } from "@getpaseo/plugin/server";
import { createFloatingDriver } from "./server/floating/driver";
import { createAlertHandlers } from "./server/handlers";
import { createSoundLoader } from "./server/sound-file";
import { claimWindowRpc, floatingClicksSubscription, loadSoundRpc, showFloatingRpc } from "./shared/contracts";
import { alertSettings } from "./shared/settings";

export default function contribute(server: PluginServerContext) {
  server.registerSettings(alertSettings);
  const load = createSoundLoader();
  const driver = createFloatingDriver();
  const handlers = createAlertHandlers(driver);
  server.handle(claimWindowRpc, handlers.claim);
  server.handle(showFloatingRpc, handlers.show);
  server.handle(floatingClicksSubscription, handlers.subscribe);
  server.handle(loadSoundRpc, ({ path }) => load(path));
  return () => driver.dispose();
}
