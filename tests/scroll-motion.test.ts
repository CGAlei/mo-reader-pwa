import { describe, expect, it } from 'vitest';
import { followScrollTarget, nextSmoothScrollPosition } from '../src/domain/scroll-motion';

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

describe('followScrollTarget', () => {
  const viewport = 300;
  const maxScroll = 1000;

  it('no mueve el scroll mientras la línea está dentro de la banda', () => {
    // Centro en 150: justo el centro de la ventana.
    expect(followScrollTarget(130, 40, viewport, 0, maxScroll)).toBeNull();
    // Centro en 180: sigue dentro (32 %–68 %).
    expect(followScrollTarget(160, 40, viewport, 0, maxScroll)).toBeNull();
  });

  it('devuelve la línea al punto de anclaje cuando sale por abajo', () => {
    // Centro en 250; el anclaje es 55 % de 300 = 165.
    expect(followScrollTarget(230, 40, viewport, 0, maxScroll)).toBe(85);
    // Con scroll actual, el centro queda en 250 - 40 = 210: fuera de la banda.
    expect(followScrollTarget(230, 40, viewport, 40, maxScroll)).toBe(85);
  });

  it('devuelve la línea al punto de anclaje cuando sale por arriba', () => {
    expect(followScrollTarget(300, 40, viewport, 300, maxScroll)).toBe(155);
  });

  it('limita a los extremos del transcript', () => {
    expect(followScrollTarget(20, 40, viewport, 0, 0)).toBeNull();
    expect(followScrollTarget(980, 40, viewport, 0, 10)).toBe(10);
  });

  it('ignora medidas inválidas', () => {
    expect(followScrollTarget(10, 40, 0, 0, 100)).toBeNull();
    expect(followScrollTarget(Number.NaN, 40, 300, 0, 100)).toBeNull();
  });
});
