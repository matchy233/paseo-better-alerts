import type { PluginClientContext } from "@getpaseo/plugin/client";
import { Platform } from "react-native";
import { contributeAlerts } from "./client/contribute";

export default function contribute(client: PluginClientContext): () => void {
  return Platform.OS === "web" ? contributeAlerts(client) : () => {};
}
