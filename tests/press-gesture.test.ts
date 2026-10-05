import { describe, expect, it } from 'vitest';
import { exceedsPressMovement } from '../src/domain/press-gesture';

describe('long press movement', () => {
  it('tolera pequeños movimientos involuntarios del dedo', () => {
    expect(exceedsPressMovement(100, 100, 108, 108)).toBe(false);
  });

  it('cancela el tap largo cuando el movimiento se convierte en scroll', () => {
    expect(exceedsPressMovement(100, 100, 100, 116)).toBe(true);
  });

  it('respeta una tolerancia configurable', () => {
    expect(exceedsPressMovement(0, 0, 6, 0, 5)).toBe(true);
  });
});
