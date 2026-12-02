import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  negotiateProviderCapabilities,
  type ProviderConfigState,
  type ProviderConnection,
  type ProviderEvent,
  type ProviderInput,
} from "@getpaseo/plugin/server/provider";

const SUPPORTED_CAPABILITIES = ["prompt.message", "permission"] as const;

const CATALOG_MODEL = {
  id: "stub-1",
  label: "Stub 1",
  isDefault: true,
};

const CATALOG_MODE = {
  id: "default",
  label: "Default",
};

const DEFAULT_CONFIG: ProviderConfigState = {
  model: CATALOG_MODEL.id,
  mode: CATALOG_MODE.id,
  models: [CATALOG_MODEL],
  modes: [CATALOG_MODE],
  thinkingOptions: [],
};

function promptText(input: Extract<ProviderInput, { type: "session.prompt" }>): string {
  if (input.prompt.input.type === "command") {
    return `/${input.prompt.input.name} ${input.prompt.input.arguments}`.trim();
  }
  return input.prompt.input.content
    .filter((part): part is Extract<typeof part, { type: "text" }> => part.type === "text")
    .map((part) => part.text)
    .join("\n")
    .trim();
}

function createStubConnection(negotiated: readonly string[]): ProviderConnection {
  const listeners = new Set<(event: ProviderEvent) => void>();
  const pendingTurns = new Map<string, { turnId: string; permissionId?: string }>();
  let sequence = 0;

  const emit = (event: ProviderEvent) => {
    for (const listener of listeners) listener(event);
  };

  return {
    version: 1,
    capabilities: negotiated,
    onEvent(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async close() {
      pendingTurns.clear();
      listeners.clear();
    },
    async send(input: ProviderInput) {
      switch (input.type) {
        case "catalog":
          emit({
            type: "catalog",
            requestId: input.requestId,
            catalog: {
              models: [CATALOG_MODEL],
              modes: [CATALOG_MODE],
              defaultModel: CATALOG_MODEL.id,
              defaultMode: CATALOG_MODE.id,
            },
          });
          return;
        case "sessions":
          emit({ type: "sessions", requestId: input.requestId, sessions: [] });
          return;
        case "session.open":
          emit({
            type: "session.opened",
            requestId: input.requestId,
            sessionId: input.sessionId,
            cwd: input.config.cwd,
            title: input.config.title,
            restoration: "core",
            capabilities: negotiated,
          });
          emit({
            type: "session.config",
            sessionId: input.sessionId,
            config: DEFAULT_CONFIG,
          });
          emit({
            type: "session.ready",
            requestId: input.requestId,
            sessionId: input.sessionId,
          });
          return;
        case "session.prompt": {
          sequence += 1;
          const turnId = `stub-turn-${sequence}`;
          const text = promptText(input);
          emit({
            type: "session.prompt_result",
            sessionId: input.sessionId,
            clientMessageId: input.prompt.clientMessageId,
            result: { type: "turn", turnId },
          });
          setTimeout(() => {
            emit({ type: "session.turn", sessionId: input.sessionId, turnId, state: "started" });
            if (text.startsWith("error")) {
              const message = text.slice("error".length).replace(/^:\s*/, "") || "Simulated stub error";
              emit({
                type: "timeline.item",
                sessionId: input.sessionId,
                item: { id: `err-${sequence}`, type: "error", message },
              });
              emit({
                type: "session.turn",
                sessionId: input.sessionId,
                turnId,
                state: "failed",
                error: { message },
              });
              return;
            }
            if (text.startsWith("permission")) {
              const permissionId = `stub-perm-${sequence}`;
              pendingTurns.set(input.sessionId, { turnId, permissionId });
              emit({
                type: "session.permission",
                sessionId: input.sessionId,
                request: {
                  id: permissionId,
                  name: "stub_check",
                  kind: "tool",
                  title: text.slice("permission".length).replace(/^:\s*/, "") || "Approve stub check",
                  description: "Simulated permission request for E2E testing.",
                },
              });
              return;
            }
            const reply = text.slice("done".length).replace(/^:\s*/, "") || text || "Completed";
            emit({
              type: "timeline.item",
              sessionId: input.sessionId,
              item: { id: `msg-${sequence}`, type: "assistant_message", text: reply },
            });
            emit({ type: "session.turn", sessionId: input.sessionId, turnId, state: "completed" });
          }, 20);
          return;
        }
        case "session.permission": {
          const pending = pendingTurns.get(input.sessionId);
          pendingTurns.delete(input.sessionId);
          emit({
            type: "session.permission_resolved",
            sessionId: input.sessionId,
            permissionId: input.permissionId,
          });
          if (pending) {
            emit({
              type: "session.turn",
              sessionId: input.sessionId,
              turnId: pending.turnId,
              state: input.response.behavior === "allow" ? "completed" : "canceled",
            });
          }
          return;
        }
        case "session.interrupt": {
          const pending = pendingTurns.get(input.sessionId);
          pendingTurns.delete(input.sessionId);
          if (pending) {
            emit({
              type: "session.turn",
              sessionId: input.sessionId,
              turnId: pending.turnId,
              state: "canceled",
            });
          }
          emit({ type: "request.completed", requestId: input.requestId });
          return;
        }
        case "session.close":
          pendingTurns.delete(input.sessionId);
          emit({ type: "session.closed", sessionId: input.sessionId });
          emit({ type: "request.completed", requestId: input.requestId });
          return;
        case "session.can_stop_runtime":
          emit({
            type: "session.can_stop_runtime",
            requestId: input.requestId,
            sessionId: input.sessionId,
            canStop: false,
          });
          return;
        case "session.configure":
          emit({ type: "session.config", sessionId: input.sessionId, config: DEFAULT_CONFIG });
          emit({ type: "request.completed", requestId: input.requestId });
          return;
        case "session.revert":
        case "session.archive":
        case "session.unarchive":
        case "request.cancel":
          emit({ type: "request.completed", requestId: input.requestId });
          return;
        default: {
          const exhaustive: never = input;
          return exhaustive;
        }
      }
    },
  };
}

export default function contribute(server: PluginServerContext) {
  server.registerProvider({
    id: "e2e-stub",
    label: "E2E Stub",
    description: "Deterministic in-process provider for Better alerts E2E tests.",
    async status() {
      return { available: true };
    },
    async connect(request) {
      if (!request.versions.includes(1)) {
        throw new Error("Provider protocol version 1 is required");
      }
      return createStubConnection(negotiateProviderCapabilities(request.capabilities, SUPPORTED_CAPABILITIES));
    },
  });
  return () => {};
}
