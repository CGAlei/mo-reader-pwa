import { describe, expect, it } from 'vitest';
import type { DictionaryIndex, ParsedSession } from '../src/domain/models';
import { buildBilingualSessionText, buildCleanSessionText, buildSessionVocabulary, buildWordRangeText, safeSessionFilename } from '../src/domain/session-export';

const parsed: ParsedSession = {
  words: [
    { text: '欢迎', start: 0, end: 0.3 },
    { text: '来到', start: 0.3, end: 0.6 },
    { text: '新', start: 0.6, end: 0.8 },
    { text: '世界', start: 0.8, end: 1.1 },
    { text: '。', start: 1.1, end: 1.2 },
    { text: '欢迎', start: 1.2, end: 1.5 },
  ],
  segments: [
    { text: '欢迎来到新世界。', translation: 'Bienvenido al nuevo mundo.', start: 0, end: 1.2 },
    { text: '欢迎。', translation: 'Bienvenido.', start: 1.2, end: 2 },
  ],
  warnings: [],
};

const dictionary: DictionaryIndex = new Map([
  ['欢迎', { hanzi: '欢迎', pinyin: 'huānyíng', meaning: 'dar la bienvenida', hoverCount: 0 }],
  ['来到', { hanzi: '来到', pinyin: 'láidào', meaning: 'llegar a', hoverCount: 0 }],
  ['世界', { hanzi: '世界', pinyin: 'shìjiè', meaning: 'mundo', hoverCount: 0 }],
]);

describe('session export', () => {
  it('usa los segmentos para conservar puntuación y separa párrafos', () => {
    expect(buildCleanSessionText(parsed)).toBe('欢迎来到新世界。\n欢迎。');
  });

  it('reconstruye una sesión heredada sin espacios artificiales en chino', () => {
    expect(buildCleanSessionText({ ...parsed, segments: [] })).toBe('欢迎来到新世界。欢迎');
  });

  it('construye un rango continuo en ambas direcciones y limita los extremos', () => {
    expect(buildWordRangeText(parsed.words, 1, 4)).toBe('来到新世界。');
    expect(buildWordRangeText(parsed.words, 4, 1)).toBe('来到新世界。');
    expect(buildWordRangeText(parsed.words, -20, 1)).toBe('欢迎来到');
  });

  it('construye texto bilingüe y devuelve vacío cuando no hay traducciones', () => {
    expect(buildBilingualSessionText(parsed)).toContain('欢迎来到新世界。\nBienvenido al nuevo mundo.');
    expect(buildBilingualSessionText({ ...parsed, segments: parsed.segments.map(({ translation: _translation, ...segment }) => segment) })).toBe('');
  });

  it('deduplica vocabulario, omite puntuación y añade contexto', () => {
    expect(buildSessionVocabulary(parsed, dictionary, 'hanzi')).toBe('欢迎\n来到\n世界');
    expect(buildSessionVocabulary(parsed, dictionary, 'enriched')).toContain('欢迎 | huānyíng | dar la bienvenida');
    expect(buildSessionVocabulary(parsed, dictionary, 'context')).toContain('Contexto: 欢迎来到新世界。');
  });

  it('crea nombres de archivo portables', () => {
    expect(safeSessionFilename('Tema: uno/dos?')).toBe('Tema- uno-dos-');
  });
});
