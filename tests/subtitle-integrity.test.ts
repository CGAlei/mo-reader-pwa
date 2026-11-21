import { describe, expect, it } from 'vitest';
import {
  assertTranslationsClean,
  clearDirtyTranslations,
  seedTranslations,
  dirtyTranslationIndexes,
  hanziLineNumbers,
  hasHanzi,
  isCleanTranslation,
  sanitizeQuotedHanzi,
} from '../src/domain/subtitle-integrity';

describe('integridad de traducciones', () => {
  it('detecta hanzi incluso dentro de una frase traducida', () => {
    expect(hasHanzi('啃老')).toBe(true);
    expect(hasHanzi('El nuevo «啃老» afecta a jóvenes.')).toBe(true);
    expect(hasHanzi('Los adultos que viven de sus padres.')).toBe(false);
  });

  it('exige texto latino y que no sea el original sin traducir', () => {
    expect(isCleanTranslation('Adultos que viven de sus padres.')).toBe(true);
    expect(isCleanTranslation('   ')).toBe(false);
    expect(isCleanTranslation('啃老', '啃老')).toBe(false);
    expect(isCleanTranslation('...')).toBe(false);
    expect(isCleanTranslation('Viven de sus padres.', 'Viven de sus padres.')).toBe(false);
  });

  it('sanea términos chinos entrecomillados conservando la frase', () => {
    expect(sanitizeQuotedHanzi('Se llama "nuevo啃老".')).toBe('Se llama.');
    expect(sanitizeQuotedHanzi('El fenómeno «新型啃老» describe a adultos que viven de sus padres.'))
      .toBe('El fenómeno describe a adultos que viven de sus padres.');
    expect(sanitizeQuotedHanzi('正常文本')).toBeNull();
    expect(sanitizeQuotedHanzi('«啃老»')).toBeNull();
  });

  it('marca como pendientes las traducciones contaminadas al reanudar', () => {
    const recovered = clearDirtyTranslations([
      { text: '啃老', translation: 'Los adultos que viven de sus padres.' },
      { text: '新型啃老', translation: 'El nuevo "nuevo啃老" crece.' },
    ]);
    expect(recovered[0].translation).toBe('Los adultos que viven de sus padres.');
    expect(recovered[1].translation).toBe('');
  });

  it('siembra traducciones limpias y deja pendientes las sucias', () => {
    const seeded = seedTranslations(
      [
        { start: 0, text: '甲', translation: '' },
        { start: 2, text: '乙', translation: '' },
        { start: 4, text: '丙', translation: '' },
      ],
      [
        { start: 0, text: '甲', translation: 'Uno.' },
        { start: 2, text: '乙', translation: 'Dos 乙.' },
      ],
    );
    expect(seeded.map((segment) => segment.translation)).toEqual(['Uno.', '', '']);
  });

  it('enumera líneas no válidas sin dejar pasar nada', () => {
    const values = ['Válida.', 'Con 啃老 dentro.', 'Otra válida.'];
    expect(dirtyTranslationIndexes(values)).toEqual([1]);
    expect(hanziLineNumbers(values)).toEqual([2]);
    expect(() => assertTranslationsClean(values)).toThrow(/2/);
    expect(() => assertTranslationsClean(['Válida.'])).not.toThrow();
  });
});
