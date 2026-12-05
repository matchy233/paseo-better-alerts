import type { TestOutcome } from "../runtime/runtime";

export const TEST_FAILURE_TEXT: Record<Exclude<TestOutcome, { ok: true }>["reason"], string> = {
  "unsupported-platform": "Floating cards need Paseo Desktop on Windows or macOS.",
  "no-theme": "The theme is not known yet. Keep the Alerts row visible in the sidebar.",
  "no-toast-surface": "No toast surface is available in this app.",
  "helper-failed": "The floating card helper could not start.",
  "no-window": "The Paseo window could not be found.",
  "no-click-stream": "Card clicks could not be connected.",
  "invalid-theme": "The theme colours could not be used for a card.",
};
