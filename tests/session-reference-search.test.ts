import 'fake-indexeddb/auto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ParsedSession, ReaderSession } from '../src/domain/models';
import { searchSessionsForWord, type ReferenceSearchProgress } from '../src/services/session-reference-search';
import { clearSessionSentenceIndexes, loadSessionSentenceIndex, sessionSearchSignature } from '../src/services/session-sentence-index';
import { loadReferencesForWord } from '../src/services/word-references-storage';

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

function makeSession(id: string, name: string, transcript: unknown, translation?: unknown): ReaderSession {
  const audio = new File([new Uint8Array([1, 2, 3])], `${name}.mp3`, { type: 'audio/mpeg', lastModified: 1 });
  const transcriptFile = new File([JSON.stringify(transcript)], `${name}.json`, { type: 'application/json', lastModified: 1 });
  const translationFile = translation
    ? new File([JSON.stringify(translation)], `${name}.es.json`, { type: 'application/json', lastModified: 1 })
    : undefined;
  return {
    id,
    category: 'Pruebas',
    name,
    folderPath: `Pruebas/Importado/${name}`,
    audio: { path: `Pruebas/Importado/${name}/${name}.mp3`, file: audio },
    transcript: { path: `Pruebas/Importado/${name}/${name}.json`, file: transcriptFile },
    translation: translationFile ? { path: `Pruebas/Importado/${name}/${name}.es.json`, file: translationFile } : undefined,
  };
}

function transcriptWithWord(word: string, text = `${word}。`): unknown {
  return {
    word_segments: [
      { word, start: 0, end: 0.5 },
      { word: '。', start: 0.5, end: 0.6 },
    ],
    segments: [{ start: 0, end: 0.6, text }],
  };
}

describe('búsqueda de oraciones en las sesiones cargadas', () => {
  it('encuentra la palabra, guarda la traducción y persiste en el banco', async () => {
    const word = '测试一';
    const session = makeSession('busqueda-1', 'Sesión uno', transcriptWithWord(word), {
      segments: [{ start: 0, end: 0.6, text: `${word}。`, translation: 'Prueba uno.' }],
    });

    const result = await searchSessionsForWord({ word, sessions: [session], libraryId: 'biblioteca-test' });

    expect(result.references).toHaveLength(1);
    expect(result.references[0].text).toBe(`${word}。`);
    expect(result.references[0].translation).toBe('Prueba uno.');
    expect(result.references[0].sources[0]).toMatchObject({ sessionId: 'busqueda-1', libraryId: 'biblioteca-test' });
    expect(result.errors).toEqual([]);

    const stored = await loadReferencesForWord(word);
    expect(stored).toHaveLength(1);
    expect(stored[0].id).toBe(result.references[0].id);
  });

  it('deduplica la misma oración encontrada en dos sesiones', async () => {
    const word = '测试二';
    const first = makeSession('busqueda-2a', 'Sesión A', transcriptWithWord(word));
    const second = makeSession('busqueda-2b', 'Sesión B', transcriptWithWord(word));

    const result = await searchSessionsForWord({ word, sessions: [first, second], libraryId: 'biblioteca-test' });

    expect(result.references).toHaveLength(1);
    expect(result.references[0].sources.map((source) => source.sessionId).sort()).toEqual(['busqueda-2a', 'busqueda-2b']);
    expect(await loadReferencesForWord(word)).toHaveLength(1);
  });

  it('prioriza la sesión abierta y emite progreso', async () => {
    const word = '测试三';
    const sessions = [
      makeSession('busqueda-3a', 'Sesión A', transcriptWithWord(word)),
      makeSession('busqueda-3b', 'Sesión B', transcriptWithWord(word)),
      makeSession('busqueda-3c', 'Sesión C', transcriptWithWord(word)),
    ];
    const progress: ReferenceSearchProgress[] = [];

    const result = await searchSessionsForWord({
      word,
      sessions,
      libraryId: 'biblioteca-test',
      currentSessionId: 'busqueda-3c',
      onProgress: (event) => progress.push(event),
    });

    expect(result.references).toHaveLength(1);
    expect(progress[0].sessionId).toBe('busqueda-3c');
    expect(progress.at(-1)?.phase).toBe('done');
    expect(progress.at(-1)?.done).toBe(3);
  });

  it('cancela y conserva lo encontrado hasta ese momento', async () => {
    const word = '测试四';
    const sessions = [
      makeSession('busqueda-4a', 'Sesión A', transcriptWithWord(word)),
      makeSession('busqueda-4b', 'Sesión B', transcriptWithWord(word)),
      makeSession('busqueda-4c', 'Sesión C', transcriptWithWord(word)),
    ];
    const controller = new AbortController();

    const result = await searchSessionsForWord({
      word,
      sessions,
      libraryId: 'biblioteca-test',
      signal: controller.signal,
      onProgress: (event) => {
        if (event.phase === 'indexing' && event.done === 1) controller.abort();
      },
    });

    expect(result.cancelled).toBe(true);
    expect(result.scannedSessions).toBe(2);
    expect(result.references).toHaveLength(1);
    expect(await loadReferencesForWord(word)).toHaveLength(1);
  });

  it('se detiene al alcanzar el aviso de seguridad', async () => {
    const word = '测试五';
    const first = makeSession('busqueda-5a', 'Sesión A', {
      word_segments: [
        { word, start: 0, end: 0.5 },
        { word: '甲', start: 0.5, end: 0.6 },
        { word: '。', start: 0.6, end: 0.7 },
      ],
      segments: [{ start: 0, end: 0.7, text: `${word}甲。` }],
    });
    const second = makeSession('busqueda-5b', 'Sesión B', {
      word_segments: [
        { word, start: 0, end: 0.5 },
        { word: '乙', start: 0.5, end: 0.6 },
        { word: '。', start: 0.6, end: 0.7 },
      ],
      segments: [{ start: 0, end: 0.7, text: `${word}乙。` }],
    });

    const result = await searchSessionsForWord({ word, sessions: [first, second], libraryId: 'biblioteca-test', safetyLimit: 1 });

    expect(result.limitReached).toBe(true);
    expect(result.references).toHaveLength(1);
    expect(result.scannedSessions).toBe(1);

    const continued = await searchSessionsForWord({ word, sessions: [first, second], libraryId: 'biblioteca-test', safetyLimit: 3 });
    expect(continued.limitReached).toBe(false);
    expect(continued.references).toHaveLength(2);
  });

  it('usa el parsed actual sin volver a leer el JSON de la sesión', async () => {
    const word = '测试六';
    const session = makeSession('busqueda-6', 'Sesión rota', transcriptWithWord(word));
    session.transcript = { ...session.transcript, file: new File(['no es json'], 'rota.json', { type: 'application/json', lastModified: 1 }) };
    const currentParsed: ParsedSession = {
      words: [
        { text: word, start: 0, end: 0.5 },
        { text: '。', start: 0.5, end: 0.6 },
      ],
      segments: [{ start: 0, end: 0.6, text: `${word}。` }],
      warnings: [],
    };

    const result = await searchSessionsForWord({
      word,
      sessions: [session],
      libraryId: 'biblioteca-test',
      currentSessionId: session.id,
      currentParsed,
    });

    expect(result.references).toHaveLength(1);
    expect(result.errors).toEqual([]);
  });

  it('guarda la sesión y los límites de audio de la oración', async () => {
    const word = '测试九';
    const session = makeSession('busqueda-9', 'Sesión audio', {
      word_segments: [
        { word, start: 10, end: 10.5 },
        { word: '。', start: 10.5, end: 10.6 },
      ],
      segments: [{ start: 10, end: 10.6, text: `${word}。` }],
    });

    const result = await searchSessionsForWord({ word, sessions: [session], libraryId: 'biblioteca-test' });
    const source = result.references[0].sources[0];

    expect(source.sessionId).toBe('busqueda-9');
    expect(source.audioStart).toBeCloseTo(9.85, 5);
    expect(source.audioEnd).toBeCloseTo(10.9, 5);
  });

  it('guarda la caché de oraciones para la siguiente búsqueda', async () => {
    const word = '测试七';
    const session = makeSession('busqueda-7', 'Sesión caché', transcriptWithWord(word));
    await searchSessionsForWord({ word, sessions: [session], libraryId: 'biblioteca-test' });

    const signature = sessionSearchSignature(session.transcript.file!, session.translation?.file);
    const cached = await loadSessionSentenceIndex(session.id, signature);
    expect(cached?.sentences).toHaveLength(1);
  });

  it('informa de una sesión dañada sin detener el resto', async () => {
    const word = '测试八';
    const broken = makeSession('busqueda-8a', 'Sesión rota', transcriptWithWord(word));
    broken.transcript = { ...broken.transcript, file: new File(['no es json'], 'rota.json', { type: 'application/json', lastModified: 1 }) };
    const healthy = makeSession('busqueda-8b', 'Sesión sana', transcriptWithWord(word));

    const result = await searchSessionsForWord({ word, sessions: [broken, healthy], libraryId: 'biblioteca-test' });

    expect(result.references).toHaveLength(1);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].sessionId).toBe('busqueda-8a');
  });
});

describe('caché de oraciones y archivos', () => {
  it('no vuelve a leer el archivo cuando el índice ya está en caché', async () => {
    const word = '测试缓存命中';
    const name = 'Sesión caché sin lectura';
    const transcriptFile = new File([JSON.stringify(transcriptWithWord(word))], `${name}.json`, { type: 'application/json', lastModified: 2 });
    const getFile = vi.fn(async () => transcriptFile);
    const session: ReaderSession = {
      id: 'busqueda-cache-sin-lectura',
      category: 'Pruebas',
      name,
      folderPath: `Pruebas/Importado/${name}`,
      audio: { path: `Pruebas/Importado/${name}/${name}.mp3`, file: new File([new Uint8Array([1])], `${name}.mp3`, { type: 'audio/mpeg', lastModified: 1 }) },
      transcript: { path: `Pruebas/Importado/${name}/${name}.json`, handle: { getFile } },
    };

    await searchSessionsForWord({ word, sessions: [session], libraryId: 'biblioteca-test' });
    expect(getFile).toHaveBeenCalledTimes(1);

    await searchSessionsForWord({ word, sessions: [session], libraryId: 'biblioteca-test' });
    expect(getFile).toHaveBeenCalledTimes(1);
  });

  it('invalida todos los índices cuando se relee la biblioteca', async () => {
    const word = '测试invalidar';
    const session = makeSession('busqueda-invalidar', 'Sesión invalidar', transcriptWithWord(word));
    await searchSessionsForWord({ word, sessions: [session], libraryId: 'biblioteca-test' });
    expect(await loadSessionSentenceIndex('busqueda-invalidar')).not.toBeNull();

    await clearSessionSentenceIndexes();
    expect(await loadSessionSentenceIndex('busqueda-invalidar')).toBeNull();
  });
});
