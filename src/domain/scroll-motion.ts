const DEFAULT_TIME_CONSTANT_MS = 160;
export const CONTINUOUS_SCROLL_ANCHOR = 0.58;

export interface TimedScrollWord {
  readonly start: number;
  readonly end: number;
}

export interface TimelineScrollLines {
  readonly lineStartTimes: readonly number[];
  readonly lineTops: readonly number[];
  readonly lineBottoms: readonly number[];
}

export interface ContinuousTimelineScrollResult {
  target: number;
  lineIndex: number;
}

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

/**
 * Construye el instante de inicio de cada línea visual a partir de las palabras
 * que contiene, garantizando tiempos finitos y monótonos no decrecientes.
 */
export function buildLineStartTimes(
  words: readonly TimedScrollWord[],
  lineStarts: readonly number[],
  lineEnds: readonly number[],
): number[] {
  const lineCount = Math.min(lineStarts.length, lineEnds.length);
  const times: number[] = [];
  let previousTime = 0;

  for (let line = 0; line < lineCount; line += 1) {
    const start = Math.max(0, Math.min(words.length, lineStarts[line] ?? 0));
    const end = Math.max(start, Math.min(words.length, lineEnds[line] ?? start));
    let lineStart = Number.NaN;
    for (let index = start; index < end; index += 1) {
      const candidate = words[index]?.start;
      if (Number.isFinite(candidate)) {
        lineStart = candidate;
        break;
      }
    }
    const safeTime = Number.isFinite(lineStart)
      ? (line > 0 ? Math.max(previousTime, lineStart) : lineStart)
      : previousTime;
    times.push(safeTime);
    previousTime = safeTime;
  }

  return times;
}

/**
 * Calcula el scroll continuo directamente desde `audioTime` sobre la curva de
 * líneas `[t(L), t(L+1)]`, sin detenerse en silencios, comas ni signos de
 * puntuación y adaptándose automáticamente a cualquier tamaño de letra/zoom.
 */
export function continuousTimelineScrollTarget(
  lines: TimelineScrollLines,
  audioTime: number,
  viewportHeight: number,
  maxScrollTop: number,
  anchorRatio = CONTINUOUS_SCROLL_ANCHOR,
): ContinuousTimelineScrollResult | null {
  const lineCount = lines.lineStartTimes.length;
  if (
    lineCount === 0
    || lines.lineTops.length !== lineCount
    || lines.lineBottoms.length !== lineCount
    || !Number.isFinite(audioTime)
    || !Number.isFinite(viewportHeight)
    || viewportHeight <= 0
    || !Number.isFinite(maxScrollTop)
    || !Number.isFinite(anchorRatio)
  ) {
    return null;
  }

  const firstTime = lines.lineStartTimes[0];
  const lastIndex = lineCount - 1;
  const lastTime = lines.lineStartTimes[lastIndex];
  if (!Number.isFinite(firstTime) || !Number.isFinite(lastTime)) return null;

  if (audioTime <= firstTime || lineCount === 1) {
    const target = continuousLineScrollTarget(
      lines.lineTops[0],
      lines.lineBottoms[0],
      lines.lineTops[0],
      lines.lineBottoms[0],
      0,
      viewportHeight,
      maxScrollTop,
      anchorRatio,
    );
    return target === null ? null : { target, lineIndex: 0 };
  }

  if (audioTime >= lastTime) {
    const target = continuousLineScrollTarget(
      lines.lineTops[lastIndex],
      lines.lineBottoms[lastIndex],
      lines.lineTops[lastIndex],
      lines.lineBottoms[lastIndex],
      0,
      viewportHeight,
      maxScrollTop,
      anchorRatio,
    );
    return target === null ? null : { target, lineIndex: lastIndex };
  }

  // Mayor índice con lineStartTimes[lineIndex] <= audioTime.
  // Como audioTime < lastTime, lineStartTimes[lineIndex + 1] > audioTime está garantizado.
  let low = 0;
  let high = lastIndex - 1;
  let lineIndex = 0;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (lines.lineStartTimes[middle] <= audioTime) {
      lineIndex = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }

  const startTime = lines.lineStartTimes[lineIndex];
  const nextTime = lines.lineStartTimes[lineIndex + 1];
  if (!Number.isFinite(startTime) || !Number.isFinite(nextTime) || nextTime <= startTime) {
    return null;
  }

  const progress = (audioTime - startTime) / (nextTime - startTime);
  const target = continuousLineScrollTarget(
    lines.lineTops[lineIndex],
    lines.lineBottoms[lineIndex],
    lines.lineTops[lineIndex + 1],
    lines.lineBottoms[lineIndex + 1],
    progress,
    viewportHeight,
    maxScrollTop,
    anchorRatio,
  );
  return target === null ? null : { target, lineIndex };
}
