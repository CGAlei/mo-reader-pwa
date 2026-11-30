const DEFAULT_TIME_CONSTANT_MS = 160;
export const CONTINUOUS_SCROLL_ANCHOR = 0.58;

export function nextSmoothScrollPosition(current: number, target: number, elapsedMs: number, timeConstantMs = DEFAULT_TIME_CONSTANT_MS): number {
  if (!Number.isFinite(current) || !Number.isFinite(target)) return target;
  if (elapsedMs <= 0) return current;
  const factor = 1 - Math.exp(-elapsedMs / Math.max(1, timeConstantMs));
  return current + (target - current) * factor;
}

/**
 * Calcula el scroll continuo para una línea. En progress 0 deja el centro de
 * la línea actual bajo el anclaje; en progress 1 deja el de la línea siguiente.
 * Así el texto se desliza durante toda la línea en vez de saltar al terminarla.
 */
export function continuousLineScrollTarget(
  currentTop: number,
  currentBottom: number,
  nextTop: number,
  nextBottom: number,
  progress: number,
  viewportHeight: number,
  maxScrollTop: number,
  anchorRatio = CONTINUOUS_SCROLL_ANCHOR,
): number | null {
  if (
    !Number.isFinite(currentTop)
    || !Number.isFinite(currentBottom)
    || !Number.isFinite(nextTop)
    || !Number.isFinite(nextBottom)
    || !Number.isFinite(progress)
    || !Number.isFinite(viewportHeight)
    || !Number.isFinite(maxScrollTop)
    || !Number.isFinite(anchorRatio)
    || viewportHeight <= 0
  ) {
    return null;
  }
  const currentCenter = currentTop + (currentBottom - currentTop) / 2;
  const nextCenter = nextTop + (nextBottom - nextTop) / 2;
  const clampedProgress = Math.max(0, Math.min(1, progress));
  const center = currentCenter + (nextCenter - currentCenter) * clampedProgress;
  return Math.max(0, Math.min(center - viewportHeight * anchorRatio, Math.max(0, maxScrollTop)));
}
