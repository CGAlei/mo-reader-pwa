export interface TranscriptWindowRange {
  start: number;
  end: number;
  topSpacer: number;
  bottomSpacer: number;
}

export interface TranscriptWindow extends TranscriptWindowRange {
  startLine: number;
  endLine: number;
}

export interface TranscriptChunkSlice {
  key: number;
  start: number;
  end: number;
}

export interface TranscriptWindowMetrics {
  tops: { readonly length: number };
  lineStarts: readonly number[];
  lineEnds: readonly number[];
  lineTops: readonly number[];
  lineBottoms: readonly number[];
  contentTop: number;
  contentBottom: number;
}

export const TRANSCRIPT_WINDOW_MIN_WORDS = 1600;
export const TRANSCRIPT_WINDOW_BEFORE_LINES = 8;
export const TRANSCRIPT_WINDOW_AFTER_LINES = 20;
export const TRANSCRIPT_WINDOW_EDGE_LINES = 5;

export function lineIndexAtScroll(
  metrics: Pick<TranscriptWindowMetrics, 'lineTops'>,
  scrollTop: number,
  viewportHeight: number,
): number {
  const lineCount = metrics.lineTops.length;
  if (lineCount === 0) return 0;
  const safeScrollTop = Number.isFinite(scrollTop) ? scrollTop : 0;
  const safeViewportHeight = Number.isFinite(viewportHeight) && viewportHeight > 0 ? viewportHeight : 0;
  const target = safeScrollTop + safeViewportHeight * 0.5;
  let low = 0;
  let high = lineCount - 1;
  let candidate = 0;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (metrics.lineTops[middle] <= target) {
      candidate = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return candidate;
}

export function shouldReuseTranscriptWindow(
  current: TranscriptWindow | null,
  anchorLine: number,
  edgeLines = TRANSCRIPT_WINDOW_EDGE_LINES,
): boolean {
  if (!current || !Number.isFinite(anchorLine)) return false;
  return anchorLine >= current.startLine + edgeLines && anchorLine <= current.endLine - edgeLines;
}

export function buildTranscriptWindow(
  anchorLine: number,
  metrics: TranscriptWindowMetrics,
  beforeLines = TRANSCRIPT_WINDOW_BEFORE_LINES,
  afterLines = TRANSCRIPT_WINDOW_AFTER_LINES,
): TranscriptWindow | null {
  const lineCount = metrics.lineTops.length;
  const wordCount = metrics.tops.length;
  if (
    lineCount === 0
    || wordCount <= 0
    || metrics.lineStarts.length !== lineCount
    || metrics.lineEnds.length !== lineCount
    || metrics.lineBottoms.length !== lineCount
    || !Number.isFinite(metrics.contentTop)
    || !Number.isFinite(metrics.contentBottom)
  ) {
    return null;
  }
  const lastLine = lineCount - 1;
  const safeAnchor = Number.isFinite(anchorLine) ? Math.trunc(anchorLine) : 0;
  const safeLine = Math.max(0, Math.min(safeAnchor, lastLine));
  const startLine = Math.max(0, safeLine - beforeLines);
  const endLine = Math.min(lastLine, safeLine + afterLines);
  const rawStart = metrics.lineStarts[startLine];
  const rawEnd = metrics.lineEnds[endLine];
  const lineTop = metrics.lineTops[startLine];
  const lineBottom = metrics.lineBottoms[endLine];
  if (
    !Number.isFinite(rawStart)
    || !Number.isFinite(rawEnd)
    || !Number.isFinite(lineTop)
    || !Number.isFinite(lineBottom)
  ) {
    return null;
  }
  const start = Math.max(0, Math.min(wordCount, rawStart));
  const end = Math.max(start, Math.min(wordCount, rawEnd));
  if (end <= start) return null;
  return {
    start,
    end,
    startLine,
    endLine,
    topSpacer: Math.max(0, lineTop - metrics.contentTop),
    bottomSpacer: Math.max(0, metrics.contentBottom - lineBottom),
  };
}

/**
 * Divide un rango [startAt, endAt) en bloques alineados a múltiplos fijos de
 * `chunkSize`. Al alinear las claves a una rejilla fija, desplazar la ventana
 * reutiliza los nodos DOM de las líneas que permanecen visibles en vez de
 * desmontar toda la ventana.
 */
export function buildTranscriptChunkSlices(
  startAt: number,
  endAt: number,
  chunkSize: number,
): TranscriptChunkSlice[] {
  if (
    !Number.isFinite(startAt)
    || !Number.isFinite(endAt)
    || !Number.isFinite(chunkSize)
    || chunkSize <= 0
  ) {
    return [];
  }
  const safeStart = Math.max(0, Math.trunc(startAt));
  const safeEnd = Math.max(0, Math.trunc(endAt));
  const safeSize = Math.max(1, Math.trunc(chunkSize));
  if (safeEnd <= safeStart) return [];

  const slices: TranscriptChunkSlice[] = [];
  const firstBase = Math.floor(safeStart / safeSize) * safeSize;
  for (let base = firstBase; base < safeEnd; base += safeSize) {
    const start = Math.max(base, safeStart);
    const end = Math.min(base + safeSize, safeEnd);
    if (end > start) slices.push({ key: base, start, end });
  }
  return slices;
}
