import { describe, expect, it } from 'vitest';
import {
  buildTranscriptChunkSlices,
  buildTranscriptWindow,
  lineIndexAtScroll,
  shouldReuseTranscriptWindow,
  type TranscriptWindowMetrics,
} from '../src/domain/transcript-window';

function makeMetrics(lineCount: number, wordsPerLine = 10, lineHeight = 50, contentTop = 100): TranscriptWindowMetrics {
  const lineStarts: number[] = [];
  const lineEnds: number[] = [];
  const lineTops: number[] = [];
  const lineBottoms: number[] = [];
  for (let line = 0; line < lineCount; line += 1) {
    lineStarts.push(line * wordsPerLine);
    lineEnds.push((line + 1) * wordsPerLine);
    const top = contentTop + line * lineHeight;
    lineTops.push(top);
    lineBottoms.push(top + lineHeight);
  }
  return {
    tops: new Int32Array(lineCount * wordsPerLine),
    lineStarts,
    lineEnds,
    lineTops,
    lineBottoms,
    contentTop,
    contentBottom: contentTop + lineCount * lineHeight,
  };
}

describe('lineIndexAtScroll', () => {
  it('encuentra la línea central del viewport por búsqueda binaria', () => {
    const metrics = makeMetrics(40, 10, 50, 100);
    expect(lineIndexAtScroll(metrics, 0, 200)).toBe(0);
    expect(lineIndexAtScroll(metrics, 450, 200)).toBe(9);
    expect(lineIndexAtScroll(metrics, 5000, 200)).toBe(39);
  });

  it('devuelve 0 ante métricas vacías o valores no finitos', () => {
    expect(lineIndexAtScroll({ lineTops: [] }, 300, 200)).toBe(0);
    const metrics = makeMetrics(10);
    expect(lineIndexAtScroll(metrics, Number.NaN, 200)).toBe(0);
    expect(lineIndexAtScroll(metrics, 200, Number.NaN)).toBe(2);
  });
});

describe('buildTranscriptWindow', () => {
  it('construye la ventana alrededor de la línea ancla y preserva el alto total con espaciadores', () => {
    const metrics = makeMetrics(60, 10, 50, 100);
    const win = buildTranscriptWindow(25, metrics);
    expect(win).toEqual({
      start: 170,
      end: 460,
      startLine: 17,
      endLine: 45,
      topSpacer: 850,
      bottomSpacer: 700,
    });
    const renderedHeight = metrics.lineBottoms[win!.endLine] - metrics.lineTops[win!.startLine];
    expect(win!.topSpacer + renderedHeight + win!.bottomSpacer).toBe(metrics.contentBottom - metrics.contentTop);
  });

  it('acota anclas fuera de rango a los extremos', () => {
    const metrics = makeMetrics(40, 10, 50, 0);
    expect(buildTranscriptWindow(-50, metrics)?.startLine).toBe(0);
    expect(buildTranscriptWindow(999, metrics)?.endLine).toBe(39);
  });

  it('devuelve null ante arrays vacíos, desalineados o rangos inválidos', () => {
    const empty = makeMetrics(0);
    expect(buildTranscriptWindow(0, empty)).toBeNull();

    const misaligned = makeMetrics(10);
    expect(buildTranscriptWindow(2, { ...misaligned, lineEnds: misaligned.lineEnds.slice(0, 5) })).toBeNull();

    const emptyRange = makeMetrics(10);
    expect(buildTranscriptWindow(2, {
      ...emptyRange,
      lineStarts: emptyRange.lineStarts.map(() => 50),
      lineEnds: emptyRange.lineEnds.map(() => 50),
    })).toBeNull();

    const nonFinite = makeMetrics(10);
    expect(buildTranscriptWindow(2, { ...nonFinite, contentBottom: Number.NaN })).toBeNull();
  });
});

describe('shouldReuseTranscriptWindow', () => {
  it('reutiliza la ventana mientras la línea ancla permanece lejos de los bordes', () => {
    const metrics = makeMetrics(60);
    const win = buildTranscriptWindow(20, metrics);
    expect(shouldReuseTranscriptWindow(win, 20)).toBe(true);
    expect(shouldReuseTranscriptWindow(win, 17)).toBe(true);
    expect(shouldReuseTranscriptWindow(win, 16)).toBe(false);
    expect(shouldReuseTranscriptWindow(win, 36)).toBe(false);
    expect(shouldReuseTranscriptWindow(null, 20)).toBe(false);
    expect(shouldReuseTranscriptWindow(win, Number.NaN)).toBe(false);
  });
});

describe('buildTranscriptChunkSlices', () => {
  it('mantiene claves estables alineadas a múltiplos fijos cuando la ventana avanza', () => {
    const before = buildTranscriptChunkSlices(120, 680, 200);
    const after = buildTranscriptChunkSlices(195, 755, 200);
    expect(before).toEqual([
      { key: 0, start: 120, end: 200 },
      { key: 200, start: 200, end: 400 },
      { key: 400, start: 400, end: 600 },
      { key: 600, start: 600, end: 680 },
    ]);
    expect(after).toEqual([
      { key: 0, start: 195, end: 200 },
      { key: 200, start: 200, end: 400 },
      { key: 400, start: 400, end: 600 },
      { key: 600, start: 600, end: 755 },
    ]);
    // Los bloques centrales mantienen exactamente el mismo rango (memo intacto)
    expect(after[1]).toEqual(before[1]);
    expect(after[2]).toEqual(before[2]);
  });

  it('cubre exactamente el rango y maneja entradas vacías o inválidas', () => {
    expect(buildTranscriptChunkSlices(0, 0, 200)).toEqual([]);
    expect(buildTranscriptChunkSlices(500, 400, 200)).toEqual([]);
    expect(buildTranscriptChunkSlices(0, 100, 0)).toEqual([]);
    expect(buildTranscriptChunkSlices(Number.NaN, 100, 200)).toEqual([]);
    expect(buildTranscriptChunkSlices(0, 450, 200)).toEqual([
      { key: 0, start: 0, end: 200 },
      { key: 200, start: 200, end: 400 },
      { key: 400, start: 400, end: 450 },
    ]);
  });
});
