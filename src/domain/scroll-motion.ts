const DEFAULT_TIME_CONSTANT_MS = 160;
export const CONTINUOUS_SCROLL_ANCHOR = 0.58;
const CRUISE_LINES_BEFORE = 4;
const CRUISE_LINES_AFTER = 5;
const DRIFT_TIME_CONSTANT_S = 2.2;
const CATCHUP_TIME_CONSTANT_S = 0.45;
const VELOCITY_INERTIA_S = 0.35;
const CATCHUP_INERTIA_S = 0.11;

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
  lineHeight: number;
}

export interface TeleprompterScrollState {
  position: number;
  velocity: number;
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
    const lineHeight = Math.max(1, lines.lineBottoms[0] - lines.lineTops[0]);
    return target === null ? null : { target, lineIndex: 0, lineHeight };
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
    const lineHeight = Math.max(1, lines.lineBottoms[lastIndex] - lines.lineTops[lastIndex]);
    return target === null ? null : { target, lineIndex: lastIndex, lineHeight };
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
  const lineHeight = Math.max(1, lines.lineBottoms[lineIndex] - lines.lineTops[lineIndex]);
  return target === null ? null : { target, lineIndex, lineHeight };
}

/**
 * Estima la velocidad media de crucero del lienzo (px/s de tiempo real) sobre
 * una ventana amplia de ~9 líneas para promediar comas, puntos y pausas cortas
 * y escalar automáticamente con el zoom actual y la velocidad de reproducción.
 */
export function estimateCruiseScrollVelocity(
  lines: TimelineScrollLines,
  lineIndex: number,
  playbackRate = 1,
): number {
  const lineCount = lines.lineStartTimes.length;
  if (
    lineCount < 2
    || lines.lineTops.length !== lineCount
    || lines.lineBottoms.length !== lineCount
    || !Number.isFinite(lineIndex)
    || !Number.isFinite(playbackRate)
    || playbackRate <= 0
  ) {
    return 0;
  }
  const safeLine = Math.max(0, Math.min(Math.trunc(lineIndex), lineCount - 1));
  const from = Math.max(0, safeLine - CRUISE_LINES_BEFORE);
  const to = Math.min(lineCount - 1, safeLine + CRUISE_LINES_AFTER);
  if (to <= from) return 0;

  const fromCenter = (lines.lineTops[from] + lines.lineBottoms[from]) / 2;
  const toCenter = (lines.lineTops[to] + lines.lineBottoms[to]) / 2;
  const deltaY = toCenter - fromCenter;
  const deltaT = lines.lineStartTimes[to] - lines.lineStartTimes[from];
  if (!Number.isFinite(deltaY) || !Number.isFinite(deltaT) || deltaY <= 0 || deltaT <= 0.25) {
    return 0;
  }
  return (deltaY / deltaT) * playbackRate;
}

/**
 * Integra el movimiento del lienzo como un teleprompter con velocidad de
 * crucero suave, inercia continua y corrección elástica de deriva.
 * Evita frenos en comas/puntos, saltos por cuantización del reloj de audio y
 * escalones por umbrales muertos de subpíxel.
 */
export function stepTeleprompterScroll(
  state: TeleprompterScrollState,
  target: number,
  cruiseVelocity: number,
  lineHeight: number,
  elapsedMs: number,
  maxScrollTop: number,
): TeleprompterScrollState {
  const boundedMax = Number.isFinite(maxScrollTop) ? Math.max(0, maxScrollTop) : 0;
  if (!Number.isFinite(state.position) || !Number.isFinite(target)) {
    const safePos = Number.isFinite(target) ? Math.max(0, Math.min(boundedMax, target)) : 0;
    return { position: safePos, velocity: 0 };
  }
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) {
    return {
      position: Math.max(0, Math.min(boundedMax, state.position)),
      velocity: Number.isFinite(state.velocity) ? state.velocity : 0,
    };
  }

  const dt = Math.min(0.05, elapsedMs / 1000);
  const currentVelocity = Number.isFinite(state.velocity) ? state.velocity : 0;
  const rawCruise = Number.isFinite(cruiseVelocity) && cruiseVelocity > 0 ? cruiseVelocity : 0;
  const safeCruise = target <= 0.5 || target >= boundedMax - 0.5 ? 0 : rawCruise;
  const safeLineHeight = Number.isFinite(lineHeight) && lineHeight > 0 ? lineHeight : 60;
  const comfortBand = Math.max(40, safeLineHeight * 1.35);

  const error = target - state.position;
  const absError = Math.abs(error);

  let desiredVelocity: number;
  let inertiaS = VELOCITY_INERTIA_S;
  if (absError <= comfortBand) {
    // Dentro de la zona de lectura cómoda, priorizamos velocidad constante de
    // crucero con una corrección muy lenta que nunca frena en seco ni retrocede.
    desiredVelocity = safeCruise > 0
      ? Math.max(0, safeCruise + error / DRIFT_TIME_CONSTANT_S)
      : error / DRIFT_TIME_CONSTANT_S;
  } else {
    // Fuera de la zona cómoda (p. ej. volver tras scrollear arriba en pausa),
    // retorna con amortiguamiento crítico (sin rebote) y aterriza en crucero.
    const excess = error - Math.sign(error) * comfortBand;
    const baseDesired = safeCruise + (Math.sign(error) * comfortBand) / DRIFT_TIME_CONSTANT_S;
    desiredVelocity = baseDesired + excess / CATCHUP_TIME_CONSTANT_S;
    const catchupBlend = Math.min(1, Math.abs(excess) / comfortBand);
    inertiaS = VELOCITY_INERTIA_S + (CATCHUP_INERTIA_S - VELOCITY_INERTIA_S) * catchupBlend;
  }

  const inertiaAlpha = 1 - Math.exp(-dt / inertiaS);
  let nextVelocity = currentVelocity + (desiredVelocity - currentVelocity) * inertiaAlpha;
  let nextPosition = state.position + nextVelocity * dt;

  if (nextPosition <= 0) {
    nextPosition = 0;
    if (nextVelocity < 0) nextVelocity = 0;
  } else if (nextPosition >= boundedMax) {
    nextPosition = boundedMax;
    if (nextVelocity > 0) nextVelocity = 0;
  }

  return { position: nextPosition, velocity: nextVelocity };
}
