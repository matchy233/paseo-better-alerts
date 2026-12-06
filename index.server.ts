import type { PluginServerContext } from "@getpaseo/plugin/server";
import { createFloatingDriver } from "./server/floating/driver";
import { createElection, createElectionHandlers } from "./server/election";
import { readDaemonServerId } from "./server/daemon-id";
import { createAlertHandlers } from "./server/handlers";
import { localDaemonKey } from "./server/identity";
import { createSoundLoader } from "./server/sound-file";
import { createSystemSoundLister } from "./server/system-sounds";
import {
  claimWindowRpc, daemonIdRpc, electAlertRpc, floatingClicksSubscription, listSystemSoundsRpc, loadSoundRpc, presenceSubscription, reportClientRpc,
  showFloatingRpc,
} from "./shared/contracts";
import { alertSettings } from "./shared/settings";

export default function contribute(server: PluginServerContext) {
  server.registerSettings(alertSettings);
  const load = createSoundLoader();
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
  server.handle(daemonIdRpc, async () => ({ serverId: await readDaemonServerId() }));
  server.handle(loadSoundRpc, ({ path }) => load(path));
  server.handle(listSystemSoundsRpc, async () => ({ sounds: await listSystemSounds() }));
  return () => driver.dispose();
}
