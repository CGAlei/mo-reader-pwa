import { describe, expect, it } from 'vitest';
import { batchTokenBudget, hasChinese, looksUntranslated } from '../src/services/session-translation';

describe('validación de traducciones por lote', () => {
  it('distingue chino sin traducir de una cita china dentro de una traducción', () => {
    expect(hasChinese('啃老')).toBe(true);
    expect(looksUntranslated('啃老')).toBe(true);
    expect(looksUntranslated('El fenómeno «啃老» describe a adultos que viven de sus padres.')).toBe(false);
    expect(looksUntranslated('Viven de sus padres.')).toBe(false);
    expect(looksUntranslated('')).toBe(false);
  });

  it('da más presupuesto de tokens a lotes más grandes', () => {
    expect(batchTokenBudget(1)).toBeLessThan(batchTokenBudget(6));
    expect(batchTokenBudget(6)).toBeLessThan(batchTokenBudget(12));
    expect(batchTokenBudget(100)).toBe(4000);
    expect(batchTokenBudget(0)).toBeGreaterThanOrEqual(1200);
  });
});
