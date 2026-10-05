export interface TimedRequestSignal {
  signal: AbortSignal;
  timedOut(): boolean;
  cleanup(): void;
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
