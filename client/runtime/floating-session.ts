import type { FloatingFailure, ShowFloatingInput } from "../../shared/contracts";
import type { ClientId } from "../../shared/ids";
import type { FloatingPort, StreamHandle } from "./ports";

interface ClickSession {
  stream?: StreamHandle;
  claimed: boolean;
}

export interface FloatingSession {
  prepare(): Promise<FloatingFailure | null>;
  show(request: Omit<ShowFloatingInput, "clientId">): Promise<FloatingFailure | null>;
}

export function createFloatingSession(input: { port: FloatingPort; clientId: ClientId; signal: AbortSignal }): FloatingSession {
  const { port, clientId, signal } = input;
  let session: ClickSession | null = null;
  let preparation: Promise<FloatingFailure | null> | undefined;

  function releaseStream(): void {
    const stream = session?.stream;
    session = null;
    stream?.release();
  }

  async function openClickSession(): Promise<ClickSession | null> {
    const opening: ClickSession = { claimed: false };
    session = opening;
    try {
      opening.stream = port.openClickStream(
        ({ target }) => {
          if (session === opening && target) port.openTarget(target);
        },
        () => {
          if (session === opening) session = null;
        },
      );
      await opening.stream.ready;
    } catch {
      if (session === opening) releaseStream();
    }
    return session === opening ? opening : null;
  }

  async function prepare(): Promise<FloatingFailure | null> {
    if (signal.aborted) return "helper-failed";
    const current = session ?? await openClickSession();
    if (signal.aborted) return "helper-failed";
    if (!current || session !== current) return "no-click-stream";
    return current.claimed ? null : claim(current);
  }

  async function claim(current: ClickSession): Promise<FloatingFailure | null> {
    try {
      const result = await port.claimWindow();
      if (signal.aborted) return "helper-failed";
      if (session !== current) return "no-click-stream";
      current.claimed = result.ok;
      return result.ok ? null : result.reason;
    } catch {
      return "helper-failed";
    }
  }

  function prepareFloating(): Promise<FloatingFailure | null> {
    preparation ??= prepare().finally(() => { preparation = undefined; });
    return preparation;
  }

  function resetAfterFailure(reason: FloatingFailure, attempted: ClickSession): void {
    if (session !== attempted) return;
    if (reason === "no-window") attempted.claimed = false;
    if (reason === "no-click-stream") releaseStream();
  }

  async function showFloating(request: Omit<ShowFloatingInput, "clientId">): Promise<FloatingFailure | null> {
    const failure = await prepareFloating();
    if (signal.aborted) return "helper-failed";
    if (failure) return failure;
    const attempted = session;
    if (!attempted?.claimed) return "no-click-stream";
    try {
      const result = await port.showFloating({ ...request, clientId });
      if (signal.aborted) return "helper-failed";
      if (result.ok) return null;
      resetAfterFailure(result.reason, attempted);
      return result.reason;
    } catch {
      return "helper-failed";
    }
  }

  signal.addEventListener("abort", () => {
    releaseStream();
  }, { once: true });

  return {
    prepare: prepareFloating,
    show: showFloating,
  };
}
