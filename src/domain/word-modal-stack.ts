/**
 * Pila de navegación de la tarjeta de palabra (`体面 › 有面子 › …`).
 *
 * La tarjeta no usa el historial del navegador para cada salto: una sola
 * entrada de historial abre el modal y la pila interna resuelve los pasos
 * intermedios. Así el botón «atrás» de Android vuelve a la palabra anterior
 * y, solo cuando ya no queda pila, cierra la tarjeta.
 */

export const WORD_MODAL_STACK_LIMIT = 12;

/** Añade una palabra al final, evitando repetir la actual y acotando la pila. */
export function pushWordModalStack(stack: readonly string[], word: string): string[] {
  const value = word.trim();
  if (!value) return [...stack];
  const next = stack.at(-1) === value ? [...stack] : [...stack, value];
  return next.slice(-WORD_MODAL_STACK_LIMIT);
}

/** Devuelve la palabra anterior y la pila restante. Sin anterior, hay que cerrar. */
export function popWordModalStack(stack: readonly string[]): { previous: string | null; stack: string[] } {
  if (stack.length <= 1) return { previous: null, stack: [] };
  const rest = stack.slice(0, -1);
  return { previous: rest.at(-1) ?? null, stack: rest };
}
