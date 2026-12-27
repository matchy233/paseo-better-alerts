import type { PluginClientContext } from "@getpaseo/plugin/client";
import { Platform } from "react-native";
import { contributeAlerts } from "./client/contribute";

export default function contribute(client: PluginClientContext): () => void {
  if (Platform.OS === "ios" || Platform.OS === "android") return () => {};
  return contributeAlerts(client);
}
