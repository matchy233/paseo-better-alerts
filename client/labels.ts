import type { AlertKind } from "../shared/settings";

export const KIND_LABEL: Record<AlertKind, string> = {
  needsInput: "Agent needs permission",
  error: "Agent errored",
  completion: "Agent finished",
  terminalNeedsInput: "Terminal needs input",
  terminalFinished: "Terminal finished",
};
