export class TimeoutError extends Error {
  constructor(message = 'La operación no respondió a tiempo.') {
    super(message);
    this.name = 'TimeoutError';
  }
}

// Chrome puede dejar una promesa de File System Access pendiente para siempre
// (por ejemplo, con handles guardados antes de Chrome 158). Ningún flujo de la
// biblioteca debe esperar sin límite: si no responde, se descarta esa vía.
export function withTimeout<T>(promise: Promise<T>, milliseconds: number, message?: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new TimeoutError(message)), milliseconds);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (reason: unknown) => {
        clearTimeout(timer);
        reject(reason);
      },
    );
  });
}

export function isTimeoutError(reason: unknown): boolean {
  return reason instanceof TimeoutError
    || (typeof DOMException !== 'undefined' && reason instanceof DOMException && reason.name === 'TimeoutError');
}
