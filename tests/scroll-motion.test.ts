import { describe, expect, it } from 'vitest';
import {
  buildLineStartTimes,
  continuousLineScrollTarget,
  continuousTimelineScrollTarget,
  estimateCruiseScrollVelocity,
  nextSmoothScrollPosition,
  stepTeleprompterScroll,
} from '../src/domain/scroll-motion';

describe('nextSmoothScrollPosition', () => {
  it('approaches the target without overshooting it', () => {
    const next = nextSmoothScrollPosition(100, 300, 16);
    expect(next).toBeGreaterThan(100);
    expect(next).toBeLessThan(300);
  });

  it('works in the reverse direction', () => {
    const next = nextSmoothScrollPosition(300, 100, 16);
    expect(next).toBeLessThan(300);
    expect(next).toBeGreaterThan(100);
  });

  it('does not move when no time elapsed', () => {
    expect(nextSmoothScrollPosition(100, 300, 0)).toBe(100);
  });
});

describe('continuousLineScrollTarget', () => {
  const viewport = 300;
  const maxScroll = 1000;

  it('ancla la línea actual al empezar y la siguiente al terminar', () => {
    expect(continuousLineScrollTarget(400, 460, 460, 520, 0, viewport, maxScroll)).toBe(256);
    expect(continuousLineScrollTarget(400, 460, 460, 520, 1, viewport, maxScroll)).toBe(316);
  });

  it('interpola el centro durante la línea', () => {
    expect(continuousLineScrollTarget(400, 460, 460, 520, 0.5, viewport, maxScroll)).toBe(286);
  });

  it('limita a los extremos y a un progreso válido', () => {
    expect(continuousLineScrollTarget(0, 60, 60, 120, 0, viewport, maxScroll)).toBe(0);
    expect(continuousLineScrollTarget(1000, 1060, 1060, 1120, 1, viewport, 500)).toBe(500);
    expect(continuousLineScrollTarget(400, 460, 460, 520, 2, viewport, maxScroll)).toBe(316);
    expect(continuousLineScrollTarget(400, 460, 460, 520, -1, viewport, maxScroll)).toBe(256);
  });

  it('devuelve null ante medidas inválidas para conservar la posición', () => {
    expect(continuousLineScrollTarget(400, 460, 460, 520, 0.5, 0, maxScroll)).toBeNull();
    expect(continuousLineScrollTarget(400, 460, 460, 520, 0.5, -100, maxScroll)).toBeNull();
    expect(continuousLineScrollTarget(Number.NaN, 460, 460, 520, 0.5, viewport, maxScroll)).toBeNull();
    expect(continuousLineScrollTarget(400, 460, 460, 520, Number.POSITIVE_INFINITY, viewport, maxScroll)).toBeNull();
    expect(continuousLineScrollTarget(400, 460, 460, 520, 0.5, viewport, Number.NaN)).toBeNull();
  });
});

describe('buildLineStartTimes', () => {
  it('extrae tiempos monótonos por línea aunque haya silencios o marcas iguales', () => {
    const words = [
      { start: 1.0, end: 1.4 },
      { start: 1.5, end: 1.9 },
      { start: 3.0, end: 3.3 }, // silencio previo de 1.1 s
      { start: 2.8, end: 3.4 }, // timestamp ligeramente desordenado
      { start: 5.0, end: 5.5 },
    ];
    expect(buildLineStartTimes(words, [0, 2, 3, 4], [2, 3, 4, 5])).toEqual([1.0, 3.0, 3.0, 5.0]);
  });
});

describe('continuousTimelineScrollTarget', () => {
  const viewport = 300;
  const maxScroll = 2000;
  const lines = {
    lineStartTimes: [2, 6, 10],
    lineTops: [400, 460, 520],
    lineBottoms: [460, 520, 580],
  };

  it('avanza sin detenerse a través de silencios y empalma exactamente entre líneas', () => {
    // Antes de empezar se queda en la primera línea
    expect(continuousTimelineScrollTarget(lines, 0.5, viewport, maxScroll)).toEqual({ target: 256, lineIndex: 0, lineHeight: 60 });
    // A mitad del tramo [2, 6] (aunque haya un silencio o punto ahí) avanza suavemente
    expect(continuousTimelineScrollTarget(lines, 4, viewport, maxScroll)).toEqual({ target: 286, lineIndex: 0, lineHeight: 60 });
    // Empalme continuo sin salto al llegar al inicio de la línea 1 (t = 6)
    const justBefore = continuousTimelineScrollTarget(lines, 5.999, viewport, maxScroll)!;
    const atBoundary = continuousTimelineScrollTarget(lines, 6.0, viewport, maxScroll)!;
    expect(Math.abs(atBoundary.target - justBefore.target)).toBeLessThan(0.1);
    expect(atBoundary).toEqual({ target: 316, lineIndex: 1, lineHeight: 60 });
    // Última línea
    expect(continuousTimelineScrollTarget(lines, 14, viewport, maxScroll)).toEqual({ target: 376, lineIndex: 2, lineHeight: 60 });
  });

  it('se adapta a zooms distintos (líneas altas/cortas vs líneas bajas/largas)', () => {
    const zoomedIn = {
      lineStartTimes: [0, 1.5, 3.0],
      lineTops: [400, 500, 600],
      lineBottoms: [500, 600, 700],
    };
    const zoomedOut = {
      lineStartTimes: [0, 6.0],
      lineTops: [400, 440],
      lineBottoms: [440, 480],
    };
    expect(continuousTimelineScrollTarget(zoomedIn, 0.75, viewport, maxScroll)?.target).toBe(326);
    expect(continuousTimelineScrollTarget(zoomedOut, 3.0, viewport, maxScroll)?.target).toBe(266);
  });

  it('maneja líneas consecutivas con el mismo tiempo inicial sin NaN', () => {
    const duplicate = {
      lineStartTimes: [1, 1, 5],
      lineTops: [400, 460, 520],
      lineBottoms: [460, 520, 580],
    };
    const result = continuousTimelineScrollTarget(duplicate, 3, viewport, maxScroll);
    expect(result).toEqual({ target: 346, lineIndex: 1, lineHeight: 60 });
  });

  it('devuelve null ante datos vacíos, desalineados o inválidos', () => {
    expect(continuousTimelineScrollTarget({ lineStartTimes: [], lineTops: [], lineBottoms: [] }, 2, viewport, maxScroll)).toBeNull();
    expect(continuousTimelineScrollTarget({ ...lines, lineTops: [400] }, 2, viewport, maxScroll)).toBeNull();
    expect(continuousTimelineScrollTarget(lines, Number.NaN, viewport, maxScroll)).toBeNull();
    expect(continuousTimelineScrollTarget(lines, 4, 0, maxScroll)).toBeNull();
  });
});

describe('estimateCruiseScrollVelocity y stepTeleprompterScroll', () => {
  it('promedia comas/puntos sobre una ventana amplia y escala con zoom y playbackRate', () => {
    // Alterna líneas rápidas (1.8 s) con líneas con pausas/puntos (4.2 s)
    const times = [0, 1.8, 6.0, 7.8, 12.0, 13.8, 18.0, 19.8, 24.0, 25.8];
    const tops = times.map((_, i) => 400 + i * 60);
    const bottoms = tops.map((t) => t + 60);
    const lines = { lineStartTimes: times, lineTops: tops, lineBottoms: bottoms };

    const v1 = estimateCruiseScrollVelocity(lines, 4, 1);
    const v2 = estimateCruiseScrollVelocity(lines, 5, 1);
    const vFast = estimateCruiseScrollVelocity(lines, 4, 1.5);
    // La velocidad de crucero apenas varía entre líneas rápidas y con pausa (~20 px/s)
    expect(v1).toBeGreaterThan(18);
    expect(v1).toBeLessThan(23);
    expect(Math.abs(v2 - v1)).toBeLessThan(2.5);
    expect(vFast).toBeCloseTo(v1 * 1.5, 4);
  });

  it('mantiene un avance completamente fluido y sin serrucho a 60 Hz aunque el audio tenga pausas y reloj a saltos de 50 ms', () => {
    const times = [0, 1.8, 6.0, 7.8, 12.0, 13.8, 18.0, 19.8, 24.0, 25.8];
    const tops = times.map((_, i) => 600 + i * 60);
    const bottoms = tops.map((t) => t + 60);
    const lines = { lineStartTimes: times, lineTops: tops, lineBottoms: bottoms };
    const viewport = 400;
    const maxScroll = 3000;

    let state = {
      position: continuousTimelineScrollTarget(lines, 6.0, viewport, maxScroll)!.target,
      velocity: estimateCruiseScrollVelocity(lines, 2, 1),
    };
    const frameDeltas: number[] = [];
    // Simular 6 segundos a 60 Hz cruzando una pausa larga (t = 6..12) con audio.currentTime cuantizado cada 50 ms
    for (let frame = 1; frame <= 360; frame += 1) {
      const realTime = 6.0 + frame * (1 / 60);
      const quantizedAudioTime = Math.floor(realTime / 0.05) * 0.05;
      const positioned = continuousTimelineScrollTarget(lines, quantizedAudioTime, viewport, maxScroll)!;
      const cruise = estimateCruiseScrollVelocity(lines, positioned.lineIndex, 1);
      const next = stepTeleprompterScroll(state, positioned.target, cruise, positioned.lineHeight, 16.67, maxScroll);
      frameDeltas.push(next.position - state.position);
      state = next;
    }

    // Ningún frame se detiene a cero ni pega saltos bruscos
    const minDelta = Math.min(...frameDeltas);
    const maxDelta = Math.max(...frameDeltas);
    expect(minDelta).toBeGreaterThan(0.15);
    expect(maxDelta).toBeLessThan(0.65);
    // La diferencia entre dos frames consecutivos es prácticamente cero (sin serrucho)
    let maxJerk = 0;
    for (let i = 1; i < frameDeltas.length; i += 1) {
      maxJerk = Math.max(maxJerk, Math.abs(frameDeltas[i] - frameDeltas[i - 1]));
    }
    expect(maxJerk).toBeLessThan(0.02);
  });

  it('retorna suavemente cuando el usuario estaba lejos (p. ej. scrolleó arriba en pausa) y permanece quieto en target=0', () => {
    // En target = 0 al inicio del documento, no adelanta el lienzo
    const atTop = stepTeleprompterScroll({ position: 0, velocity: 0 }, 0, 25, 60, 16.67, 2000);
    expect(atTop.position).toBe(0);
    expect(atTop.velocity).toBe(0);

    // Desde 600 px arriba, retorna suavemente hacia el objetivo 800
    let state = { position: 200, velocity: 0 };
    for (let i = 0; i < 60; i += 1) {
      state = stepTeleprompterScroll(state, 800, 24, 60, 16.67, 2000);
    }
    expect(state.position).toBeGreaterThan(680);
    expect(state.position).toBeLessThan(860);
  });
});
