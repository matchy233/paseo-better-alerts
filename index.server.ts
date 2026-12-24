import type { PluginServerContext } from "@getpaseo/plugin/server";
import { createFloatingDriver } from "./server/floating/driver";
import { createElection, createElectionHandlers } from "./server/election";
import { createAlertHandlers } from "./server/handlers";
import { localDaemonKey } from "./server/identity";
import { createNotificationSounds } from "./server/notification-sounds";
import { createSoundLoader } from "./server/sound-file";
import { createSystemSoundLister } from "./server/system-sounds";
import {
  claimWindowRpc, electAlertRpc, floatingClicksSubscription, listSystemSoundsRpc, loadSoundRpc,
  notificationSoundsInfoRpc, presenceSubscription, reportClientRpc, resolveNotificationSoundRpc, showFloatingRpc,
} from "./shared/contracts";
import { alertSettings } from "./shared/settings";

export default function contribute(server: PluginServerContext) {
  server.registerSettings(alertSettings);
  const notificationSounds = createNotificationSounds();
  const load = createSoundLoader(undefined, notificationSounds);
  const listSystemSounds = createSystemSoundLister();
  const driver = createFloatingDriver();
  const handlers = createAlertHandlers(driver);
  server.handle(claimWindowRpc, handlers.claim);
  server.handle(showFloatingRpc, handlers.show);
  server.handle(floatingClicksSubscription, handlers.subscribe);
  const election = createElectionHandlers(createElection(), localDaemonKey());
  server.handle(presenceSubscription, election.presence);
  server.handle(reportClientRpc, election.report);
  server.handle(electAlertRpc, election.elect);
  server.handle(loadSoundRpc, ({ path }) => load(path));
  server.handle(listSystemSoundsRpc, async () => ({ sounds: await listSystemSounds() }));
  server.handle(notificationSoundsInfoRpc, (input) => notificationSounds.inspect(input));
  server.handle(resolveNotificationSoundRpc, (input) => notificationSounds.resolve(input));
  return () => driver.dispose();
}
