import { describe, expect, it } from 'vitest';
import { batchTokenBudget, seedFromSavedJob } from '../src/services/session-translation';
import { hasHanzi, hasTranslatableContent } from '../src/domain/subtitle-integrity';

describe('validación de traducciones por lote', () => {
  it('detecta cualquier carácter chino, también dentro de una frase traducida', () => {
    expect(hasHanzi('啃老')).toBe(true);
    expect(hasHanzi('El fenómeno «啃老» describe a adultos que viven de sus padres.')).toBe(true);
    expect(hasHanzi('Viven de sus padres.')).toBe(false);
    expect(hasHanzi('')).toBe(false);
  });

  it('reutiliza el trabajo guardado aunque la puntuación cambie la segmentación', () => {
    const seeded = seedFromSavedJob([
      { start: 0, end: 1, text: '甲。', translation: '' },
      { start: 1, end: 2, text: '乙。', translation: '' },
    ], [
      { start: 0, text: '甲', translation: 'Uno.' },
      { start: 1, text: '乙。', translation: 'Dos.' },
    ]);

    expect(seeded.map((segment) => segment.translation)).toEqual(['Uno.', 'Dos.']);
  });

  it('no reutiliza una traducción si el texto de la frase cambió', () => {
    const seeded = seedFromSavedJob([
      { start: 0, text: '完全不同。', translation: '' },
    ], [
      { start: 0, text: '甲。', translation: 'Uno.' },
    ]);

    expect(seeded[0].translation).toBe('');
  });

  it('distingue líneas traducibles de puntuación suelta', () => {
    expect(hasTranslatableContent('。')).toBe(false);
    expect(hasTranslatableContent('...')).toBe(false);
    expect(hasTranslatableContent('你好')).toBe(true);
    expect(hasTranslatableContent('Hola')).toBe(true);
  });

  it('da más presupuesto de tokens a lotes más grandes', () => {
    expect(batchTokenBudget(1)).toBeLessThan(batchTokenBudget(6));
    expect(batchTokenBudget(6)).toBeLessThan(batchTokenBudget(12));
    expect(batchTokenBudget(100)).toBe(4000);
    expect(batchTokenBudget(0)).toBeGreaterThanOrEqual(1200);
  });
});
