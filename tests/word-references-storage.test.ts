import 'fake-indexeddb/auto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { SentenceUnit } from '../src/domain/sentence-units';
import { createSentenceReference, mergeSentenceReferences, type SentenceReference } from '../src/domain/word-references';
import {
  createSessionSentenceIndex,
  deleteSessionSentenceIndex,
  loadSessionSentenceIndex,
  saveSessionSentenceIndex,
  sessionFileSignature,
} from '../src/services/session-sentence-index';
import {
  deleteReferencesForWord,
  loadReferencedWords,
  loadReferencesForWord,
  mergeReferences,
  saveReferences,
} from '../src/services/word-references-storage';

beforeAll(() => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value); },
    removeItem: (key: string) => { storage.delete(key); },
    clear: () => { storage.clear(); },
    key: (index: number) => [...storage.keys()][index] ?? null,
    get length() { return storage.size; },
  });
});

afterAll(() => {
  vi.unstubAllGlobals();
});

function unit(text: string, normalizedText: string, start: number, end: number, words: string[] = []): SentenceUnit {
  return {
    text,
    normalizedText,
    start,
    end,
    words,
    audioStart: start,
    audioEnd: end,
  };
}

function session(id: string, name = `Sesión ${id}`) {
  return {
    sessionId: id,
    sessionName: name,
    libraryId: 'biblioteca-test',
    folderPath: `Importado/${name}`,
  };
}

function makeReference(word: string, text: string, normalizedText: string, sessionId: string, now = '2026-11-22T10:00:00.000Z'): SentenceReference {
  return createSentenceReference({
    word,
    sentence: unit(text, normalizedText, 0, 2, [word]),
    session: session(sessionId),
    now,
  });
}

describe('almacenamiento del banco de oraciones', () => {
  it('guarda y recupera varias oraciones por palabra', async () => {
    const word = 'palabra-uno';
    const first = makeReference(word, '句子一。', '句子一.', 'sesion-uno', '2026-11-22T10:00:00.000Z');
    const second = makeReference(word, '句子二。', '句子二.', 'sesion-uno', '2026-11-22T11:00:00.000Z');

    await saveReferences([first, second]);
    const loaded = await loadReferencesForWord(word);

    expect(loaded).toHaveLength(2);
    expect(loaded.map((item) => item.text)).toEqual(['句子一。', '句子二。']);
    expect(await loadReferencesForWord('palabra-inexistente')).toEqual([]);
  });

  it('devuelve las palabras que tienen al menos una oración guardada', async () => {
    const first = makeReference('palabra-oracion-a', '句子 A。', '句子 A.', 'sesion-oracion-a');
    const second = makeReference('palabra-oracion-b', '句子 B。', '句子 B.', 'sesion-oracion-b');
    const third = makeReference('palabra-oracion-a', '句子 C。', '句子 C.', 'sesion-oracion-c');
    await saveReferences([first, second, third]);

    const words = await loadReferencedWords();
    expect(words.has('palabra-oracion-a')).toBe(true);
    expect(words.has('palabra-oracion-b')).toBe(true);
    expect(words.has('palabra-sin-oracion')).toBe(false);
  });

  it('fusiona una oración existente y añade palabras y fuentes', async () => {
    const word = 'palabra-dos';
    const first = makeReference(word, '同一句。', '同一句.', 'sesion-a', '2026-11-22T10:00:00.000Z');
    await saveReferences([first]);

    const incoming = mergeSentenceReferences(first, {
      ...first,
      words: [word, 'otra-palabra'],
      occurrences: { [word]: 2, 'otra-palabra': 1 },
      sources: [{
        sessionId: 'sesion-b',
        sessionName: 'Sesión B',
        libraryId: 'biblioteca-test',
        folderPath: 'Importado/Sesión B',
        start: 10,
        end: 12,
        lastSeenAt: '2026-11-23T10:00:00.000Z',
      }],
      updatedAt: '2026-11-23T10:00:00.000Z',
    });

    const merged = await mergeReferences([incoming]);
    const loaded = await loadReferencesForWord(word);

    expect(merged).toHaveLength(1);
    expect(loaded).toHaveLength(1);
    expect(loaded[0].words).toEqual([word, 'otra-palabra']);
    expect(loaded[0].occurrences).toEqual({ [word]: 2, 'otra-palabra': 1 });
    expect(loaded[0].sources).toHaveLength(2);
    expect(loaded[0].sources.map((source) => source.sessionId).sort()).toEqual(['sesion-a', 'sesion-b']);
  });

  it('quita una palabra sin borrar la oración si queda otra', async () => {
    const word = 'palabra-tres';
    const other = 'otra-tres';
    const first = makeReference(word, '句子三。', '句子三.', 'sesion-tres');
    const withOther = mergeSentenceReferences(first, {
      ...first,
      words: [word, other],
      occurrences: { [word]: 1, [other]: 1 },
      updatedAt: '2026-11-23T10:00:00.000Z',
    });
    await saveReferences([withOther]);

    await deleteReferencesForWord(word);

    expect(await loadReferencesForWord(word)).toEqual([]);
    const remaining = await loadReferencesForWord(other);
    expect(remaining).toHaveLength(1);
    expect(remaining[0].words).toEqual([other]);
  });

  it('borra la referencia cuando la palabra era la única', async () => {
    const word = 'palabra-cuatro';
    const first = makeReference(word, '句子四。', '句子四.', 'sesion-cuatro');
    await saveReferences([first]);

    await deleteReferencesForWord(word);
    expect(await loadReferencesForWord(word)).toEqual([]);
  });
});

describe('caché de oraciones por sesión', () => {
  const words = [
    { text: '今天', start: 0, end: 0.4 },
    { text: '。', start: 0.4, end: 0.5 },
  ];

  it('guarda, recupera y valida la firma', async () => {
    const index = createSessionSentenceIndex('sesion-cache', sessionFileSignature({ size: 100, lastModified: 1 }), words, [], '2026-11-22T10:00:00.000Z');
    await saveSessionSentenceIndex(index);

    const loaded = await loadSessionSentenceIndex('sesion-cache', '100:1');
    expect(loaded?.sentences).toHaveLength(1);
    expect(loaded?.sentences[0].text).toBe('今天。');
    expect(await loadSessionSentenceIndex('sesion-cache', '100:2')).toBeNull();
    expect(await loadSessionSentenceIndex('sesion-inexistente')).toBeNull();
  });

  it('elimina el índice de una sesión', async () => {
    const index = createSessionSentenceIndex('sesion-borrar', '1:1', words);
    await saveSessionSentenceIndex(index);
    await deleteSessionSentenceIndex('sesion-borrar');
    expect(await loadSessionSentenceIndex('sesion-borrar')).toBeNull();
  });
});
