import { describe, expect, it } from 'vitest';
import {
  assertTranslationsClean,
  clearDirtyTranslations,
  seedTranslations,
  dirtyTranslationIndexes,
  hanziLineNumbers,
  hasHanzi,
  isCleanTranslation,
  translationQualityReport,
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

  it('acepta términos chinos cuando la línea está traducida', () => {
    expect(isCleanTranslation('Se llama "nuevo啃老".')).toBe(true);
    expect(isCleanTranslation('El fenómeno «新型啃老» describe a adultos que viven de sus padres.')).toBe(true);
    expect(isCleanTranslation('「啃老」')).toBe(false);
  });

  it('marca como pendientes solo las líneas sin traducir al reanudar', () => {
    const recovered = clearDirtyTranslations([
      { text: '啃老', translation: 'Los adultos que viven de sus padres.' },
      { text: '新型啃老', translation: 'El nuevo "nuevo啃老" crece.' },
      { text: '啃老', translation: '啃老' },
    ]);
    expect(recovered[0].translation).toBe('Los adultos que viven de sus padres.');
    expect(recovered[1].translation).toBe('El nuevo "nuevo啃老" crece.');
    expect(recovered[2].translation).toBe('');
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
        { start: 4, text: '丙', translation: '丙' },
      ],
    );
    expect(seeded.map((segment) => segment.translation)).toEqual(['Uno.', 'Dos 乙.', '']);
  });

  it('acepta líneas que solo son puntuación cuando se conservan igual', () => {
    expect(isCleanTranslation('。', '。')).toBe(true);
    expect(isCleanTranslation('...', '...')).toBe(true);
    expect(isCleanTranslation('。', '你好。')).toBe(false);
    expect(dirtyTranslationIndexes(['。', '你好'], ['。', '你好。'])).toEqual([1]);
  });

  it('enumera líneas sin traducir sin dejar pasar nada', () => {
    const values = ['Válida.', 'Con 啃老 dentro.', '啃老'];
    expect(dirtyTranslationIndexes(values)).toEqual([2]);
    expect(hanziLineNumbers(values)).toEqual([2, 3]);
    expect(() => assertTranslationsClean(values)).toThrow(/3/);
    expect(() => assertTranslationsClean(['Válida.', 'El término «啃老» citado.'])).not.toThrow();
  });
});

describe('métricas de calidad del subtítulo', () => {
  it('cuenta líneas largas, rápidas y sin traducir', () => {
    const report = translationQualityReport([
      { start: 0, end: 5, text: '很短', translation: 'Corto.' },
      { start: 5, end: 5.5, text: '短句', translation: 'Una frase bastante larga para medio segundo de audio.' },
      { start: 6, end: 9, text: '很长很长的中文句子', translation: 'Esta traducción es mucho más larga que el original y además se lee muy rápido, por eso cuenta como línea rápida y larga a la vez.' },
    ]);
    expect(report.total).toBe(3);
    expect(report.untranslated).toBe(0);
    expect(report.fast).toBeGreaterThanOrEqual(2);
    expect(report.long).toBeGreaterThanOrEqual(1);
    expect(report.worstCharactersPerSecond).toBeGreaterThan(22);
  });

  it('marca como sin traducir las líneas que solo tienen chino', () => {
    const report = translationQualityReport([{ start: 0, end: 2, text: '啃老', translation: '啃老' }]);
    expect(report.untranslated).toBe(1);
  });
});
