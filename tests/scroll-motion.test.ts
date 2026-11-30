import { describe, expect, it } from 'vitest';
import { continuousLineScrollTarget, nextSmoothScrollPosition } from '../src/domain/scroll-motion';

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
