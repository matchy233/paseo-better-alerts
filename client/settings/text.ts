import type { TestOutcome } from "../runtime/runtime";

export const TEST_FAILURE_TEXT: Record<Exclude<TestOutcome, { ok: true }>["reason"], string> = {
  "unsupported-platform": "Floating cards need Paseo Desktop on Windows or macOS.",
  "no-theme": "The theme is not known yet. Keep the Alerts row visible in the sidebar.",
  "no-toast-surface": "No toast surface is available in this app.",
  "notifications-unsupported": "System notifications are not available in this app.",
  "notifications-denied": "System notification permission was denied. Allow notifications in system or browser settings.",
  "notifications-failed": "The system notification could not be shown.",
  "helper-failed": "The floating card helper could not start.",
  "no-window": "The Paseo window could not be found.",
  "no-click-stream": "Card clicks could not be connected.",
  "invalid-theme": "The theme colours could not be used for a card.",
};
