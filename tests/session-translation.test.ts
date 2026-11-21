import { describe, expect, it } from 'vitest';
import { batchTokenBudget } from '../src/services/session-translation';
import { hasHanzi } from '../src/domain/subtitle-integrity';

describe('validación de traducciones por lote', () => {
  it('detecta cualquier carácter chino, también dentro de una frase traducida', () => {
    expect(hasHanzi('啃老')).toBe(true);
    expect(hasHanzi('El fenómeno «啃老» describe a adultos que viven de sus padres.')).toBe(true);
    expect(hasHanzi('Viven de sus padres.')).toBe(false);
    expect(hasHanzi('')).toBe(false);
  });

  it('da más presupuesto de tokens a lotes más grandes', () => {
    expect(batchTokenBudget(1)).toBeLessThan(batchTokenBudget(6));
    expect(batchTokenBudget(6)).toBeLessThan(batchTokenBudget(12));
    expect(batchTokenBudget(100)).toBe(4000);
    expect(batchTokenBudget(0)).toBeGreaterThanOrEqual(1200);
  });
});
