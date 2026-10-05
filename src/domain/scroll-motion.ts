const DEFAULT_TIME_CONSTANT_MS = 105;

export function nextSmoothScrollPosition(current: number, target: number, elapsedMs: number, timeConstantMs = DEFAULT_TIME_CONSTANT_MS): number {
  if (!Number.isFinite(current) || !Number.isFinite(target)) return target;
  if (elapsedMs <= 0) return current;
  const factor = 1 - Math.exp(-elapsedMs / Math.max(1, timeConstantMs));
  return current + (target - current) * factor;
}
