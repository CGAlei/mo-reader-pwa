const DEFAULT_TIME_CONSTANT_MS = 160;

export function nextSmoothScrollPosition(current: number, target: number, elapsedMs: number, timeConstantMs = DEFAULT_TIME_CONSTANT_MS): number {
  if (!Number.isFinite(current) || !Number.isFinite(target)) return target;
  if (elapsedMs <= 0) return current;
  const factor = 1 - Math.exp(-elapsedMs / Math.max(1, timeConstantMs));
  return current + (target - current) * factor;
}

export interface FollowScrollOptions {
  /** Punto de la ventana donde se deja la línea activa cuando hay que mover el scroll. */
  anchorRatio: number;
  /** Límite superior de la banda en la que no se mueve nada. */
  upperRatio: number;
  /** Límite inferior de la banda en la que no se mueve nada. */
  lowerRatio: number;
}

export const DEFAULT_FOLLOW_SCROLL: FollowScrollOptions = {
  anchorRatio: 0.55,
  upperRatio: 0.32,
  lowerRatio: 0.68,
};

/**
 * Devuelve el scrollTop necesario para devolver la línea activa a la banda de
 * seguimiento, o null si ya está dentro de la banda o si el movimiento sería
 * imperceptible. Trabaja por línea, no por palabra: evita el efecto escalera.
 */
export function followScrollTarget(
  lineTop: number,
  lineHeight: number,
  viewportHeight: number,
  currentScrollTop: number,
  maxScrollTop: number,
  options: FollowScrollOptions = DEFAULT_FOLLOW_SCROLL,
): number | null {
  if (
    !Number.isFinite(lineTop)
    || !Number.isFinite(lineHeight)
    || !Number.isFinite(viewportHeight)
    || !Number.isFinite(currentScrollTop)
    || !Number.isFinite(maxScrollTop)
    || viewportHeight <= 0
  ) {
    return null;
  }

  const lineCenter = lineTop + lineHeight / 2;
  const viewportPosition = lineCenter - currentScrollTop;
  const upper = viewportHeight * options.upperRatio;
  const lower = viewportHeight * options.lowerRatio;
  if (viewportPosition >= upper && viewportPosition <= lower) return null;

  const target = lineCenter - viewportHeight * options.anchorRatio;
  const clamped = Math.max(0, Math.min(target, Math.max(0, maxScrollTop)));
  return Math.abs(clamped - currentScrollTop) <= 0.5 ? null : clamped;
}
