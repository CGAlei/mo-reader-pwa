import { describe, expect, it } from 'vitest';
import { anchoredScrollTop, centeredScrollTop, findActiveIndex } from '../src/domain/timeline';

describe('findActiveIndex', () => {
  const items = [
    { start: 0, end: 0.5 },
    { start: 0.8, end: 1.2 },
    { start: 1.2, end: 2 },
  ];

  it('encuentra elementos activos y respeta silencios', () => {
    expect(findActiveIndex(items, 0.2)).toBe(0);
    expect(findActiveIndex(items, 0.6)).toBe(-1);
    expect(findActiveIndex(items, 1.2)).toBe(2);
  });
});

describe('centeredScrollTop', () => {
  it('centra dentro del contenedor sin desplazar fuera de sus límites', () => {
    expect(centeredScrollTop(500, 50, 300, 1000)).toBe(375);
    expect(centeredScrollTop(20, 40, 300, 1000)).toBe(0);
    expect(centeredScrollTop(1400, 40, 300, 1000)).toBe(1000);
  });
});

describe('anchoredScrollTop', () => {
  it('restaura la palabra en el mismo punto visible y limita los extremos', () => {
    expect(anchoredScrollTop(720, 180, 1200)).toBe(540);
    expect(anchoredScrollTop(80, 180, 1200)).toBe(0);
    expect(anchoredScrollTop(1800, 180, 1200)).toBe(1200);
    expect(anchoredScrollTop(300, 0, -20)).toBe(0);
  });
});
