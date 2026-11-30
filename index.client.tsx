import type { PluginClientContext } from "@getpaseo/plugin/client";
import { contributeAlerts } from "./client/contribute";

export default function contribute(client: PluginClientContext): () => void {
  return contributeAlerts(client);
}
