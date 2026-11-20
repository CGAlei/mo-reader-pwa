export interface TimedRequestSignal {
  signal: AbortSignal;
  timedOut(): boolean;
  cleanup(): void;
}

export interface TimedFetchOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  timeoutMessage?: string;
}

/**
 * `fetch` con límite de tiempo. Evita que una petición a un proveedor de IA
 * quede pendiente para siempre (p. ej. OpenRouter sin responder).
 * Respeta una señal externa (cancelación del usuario) además del timeout.
 */
export async function timedFetch(input: RequestInfo | URL, init: RequestInit = {}, options: TimedFetchOptions = {}): Promise<Response> {
  const parent = options.signal ?? (init.signal ?? undefined);
  const request = createTimedRequestSignal(parent, options.timeoutMs ?? 120_000);
  try {
    return await fetch(input, { ...init, signal: request.signal });
  } catch (reason) {
    if (request.timedOut()) throw new Error(options.timeoutMessage ?? 'La solicitud tardó demasiado y se canceló.');
    throw reason;
  } finally {
    request.cleanup();
  }
}

export function createTimedRequestSignal(parent: AbortSignal | undefined, timeoutMs: number): TimedRequestSignal {
  const controller = new AbortController();
  let timeoutReached = false;
  const abortFromParent = () => controller.abort(parent?.reason);
  if (parent?.aborted) abortFromParent();
  else parent?.addEventListener('abort', abortFromParent, { once: true });
  const timeout = setTimeout(() => {
    timeoutReached = true;
    controller.abort(new DOMException('Tiempo de espera agotado', 'TimeoutError'));
  }, timeoutMs);
  return {
    signal: controller.signal,
    timedOut: () => timeoutReached,
    cleanup: () => {
      clearTimeout(timeout);
      parent?.removeEventListener('abort', abortFromParent);
    },
  };
}
