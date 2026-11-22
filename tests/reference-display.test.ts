import { describe, expect, it } from 'vitest';
import type { SentenceUnit } from '../src/domain/sentence-units';
import { createSentenceReference, type SentenceReference } from '../src/domain/word-references';
import { formatReferenceTime, sortReferencesForWord } from '../src/domain/reference-display';

function unit(text: string, normalizedText: string, words: string[] = ['测试']): SentenceUnit {
  return {
    text,
    normalizedText,
    start: 0,
    end: 1,
    words,
    audioStart: 0,
    audioEnd: 1,
  };
}

function reference(sessionId: string, text: string, normalizedText: string, translation?: string, words = ['测试']): SentenceReference {
  const created = createSentenceReference({
    word: words[0],
    sentence: { ...unit(text, normalizedText, words), translation },
    session: {
      sessionId,
      sessionName: `Sesión ${sessionId}`,
      libraryId: 'biblioteca-test',
      folderPath: `Importado/${sessionId}`,
    },
    now: '2026-11-22T10:00:00.000Z',
  });
  return { ...created, translation };
}

describe('formato de tiempo de una oración', () => {
  it('muestra minutos y segundos', () => {
    expect(formatReferenceTime(0)).toBe('0:00');
    expect(formatReferenceTime(65)).toBe('1:05');
    expect(formatReferenceTime(600)).toBe('10:00');
  });

  it('incluye horas cuando hace falta', () => {
    expect(formatReferenceTime(3661)).toBe('1:01:01');
  });
});

describe('orden de las oraciones', () => {
  it('pone primero la sesión abierta', () => {
    const refs = [
      reference('sesion-b', '句子乙。', '句子乙.'),
      reference('sesion-a', '句子甲。', '句子甲.'),
      reference('sesion-c', '句子丙。', '句子丙.'),
    ];

    expect(sortReferencesForWord(refs, 'sesion-b')[0].sources[0].sessionId).toBe('sesion-b');
  });

  it('reparte una oración por sesión antes de repetir sesión', () => {
    const refs = [
      reference('sesion-a', '甲一。', '甲一.'),
      reference('sesion-a', '甲二。', '甲二.'),
      reference('sesion-b', '乙一。', '乙一.'),
      reference('sesion-c', '丙一。', '丙一.'),
    ];

    const sorted = sortReferencesForWord(refs, 'sesion-a');
    expect(sorted.slice(0, 3).map((item) => item.sources[0].sessionId)).toEqual(['sesion-a', 'sesion-b', 'sesion-c']);
    expect(sorted[3].sources[0].sessionId).toBe('sesion-a');
  });

  it('prefiere las oraciones con traducción dentro de la misma sesión', () => {
    const withoutTranslation = reference('sesion-a', '没有翻译。', '没有翻译.');
    const withTranslation = reference('sesion-a', '有翻译。', '有翻译.', 'Con traducción.');

    const sorted = sortReferencesForWord([withoutTranslation, withTranslation], 'sesion-a');
    expect(sorted[0].id).toBe(withTranslation.id);
  });
});
