import 'fake-indexeddb/auto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEnrichmentBackup, restoreEnrichmentBackup, verifyEnrichmentBackup } from '../src/services/enrichment-backup';
import { DATABASE_STORES, openMoReaderDatabase } from '../src/services/database';
import { parseDictionaryText } from '../src/domain/dictionary-parser';
import { collocationKey } from '../src/domain/collocation';
import { createSentenceReference } from '../src/domain/word-references';
import { buildReferenceAudioRecord, sha256Hex } from '../src/services/reference-audio-generation';
import { deleteInteractThread, loadInteractThread, saveInteractThread } from '../src/services/interact-storage';
import type { InteractThread } from '../src/domain/interact';
import bundledLexiconText from '../src/assets/lexicon-core.v1.jsonl?raw';

const insight = {
  version: 2,
  word: '学习',
  pinyin: 'xuéxí',
  explanationZh: '表示通过阅读或练习获得知识和技能，是日常学习场景里最常用的词之一。',
  examples: [{ zh: '我每天学习汉语。', pinyin: 'Wǒ měitiān xuéxí Hànyǔ.' }, { zh: '学习需要坚持。', pinyin: 'Xuéxí xūyào jiānchí.' }],
  usage: { frequency: 'cotidiana', memorize: true, preferredAlternativeZh: null },
  generation: { provider: 'openrouter', model: 'qwen/qwen3-8b', promptVersion: 2, generatedAt: '2026-10-01T00:00:00.000Z' },
};

const record = {
  version: 2, word: '学习', pinyin: 'xuéxí', meaning: 'estudiar', firstSeenAt: '2026-10-01T00:00:00.000Z', lastSeenAt: '2026-10-02T00:00:00.000Z',
  tapCount: 2, longPressCount: 1, insightGenerationCount: 1, audioPlayCount: 1, interestScore: 9, favorite: true, tags: [], collectionStatus: 'active',
  partOfSpeech: [], semanticTags: [], relatedWords: [], hasInsight: true, hasAudio: true, sessionIds: ['lesson'],
};

function installLocalStorage(): void {
  if (typeof globalThis.localStorage?.getItem === 'function') return;
  const memory = new Map<string, string>();
  const storage: Storage = {
    get length() { return memory.size; },
    clear: () => memory.clear(),
    getItem: (key) => memory.get(key) ?? null,
    key: (index) => [...memory.keys()][index] ?? null,
    removeItem: (key) => { memory.delete(key); },
    setItem: (key, value) => { memory.set(key, String(value)); },
  };
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });
}

function putValue(store: string, value: unknown, key: IDBValidKey): Promise<void> {
  return openMoReaderDatabase().then((database) => new Promise<void>((resolve, reject) => {
    const request = database.transaction(store, 'readwrite').objectStore(store).put(value, key);
    request.onsuccess = () => { database.close(); resolve(); };
    request.onerror = () => { database.close(); reject(request.error); };
  }));
}

function readValue<T>(store: string, key: IDBValidKey): Promise<T | undefined> {
  return openMoReaderDatabase().then((database) => new Promise<T | undefined>((resolve, reject) => {
    const request = database.transaction(store, 'readonly').objectStore(store).get(key);
    request.onsuccess = () => { database.close(); resolve(request.result as T | undefined); };
    request.onerror = () => { database.close(); reject(request.error); };
  }));
}

function deleteValue(store: string, key: IDBValidKey): Promise<void> {
  return openMoReaderDatabase().then((database) => new Promise<void>((resolve, reject) => {
    const request = database.transaction(store, 'readwrite').objectStore(store).delete(key);
    request.onsuccess = () => { database.close(); resolve(); };
    request.onerror = () => { database.close(); reject(request.error); };
  }));
}

beforeAll(() => installLocalStorage());
afterAll(() => { globalThis.localStorage?.clear(); });

describe('backup: ciclo completo exportar/verificar/restaurar', () => {
  it('conserva los audios TTS intactos tras exportar y restaurar en streaming', async () => {
    const dictionary = parseDictionaryText(bundledLexiconText);
    const audioBytes = new Uint8Array([0, 1, 2, 3, 250, 128, 64, 32]);
    const collocationId = collocationKey('学习', '学习汉语');
    const collocationBytes = new Uint8Array([9, 8, 7, 6, 5]);
    const tutorId = '学习\u0000练习';
    const tutorBytes = new Uint8Array([4, 4, 4, 4]);
    await putValue(DATABASE_STORES.insightAudio, new Blob([audioBytes], { type: 'audio/mpeg' }), '学习');
    await putValue(DATABASE_STORES.wordInsights, insight, '学习');
    await putValue(DATABASE_STORES.wordRecords, record, '学习');
    await putValue(DATABASE_STORES.collocations, {
      version: 1, word: '学习', generatedAt: '2026-10-01T00:00:00.000Z',
      generation: { provider: 'openrouter', model: 'test/model', promptVersion: 1, generatedAt: '2026-10-01T00:00:00.000Z' },
      items: [{ id: collocationId, text: '学习汉语', pinyin: 'xuéxí Hànyǔ', translation: 'estudiar chino', category: 'communication' }],
    }, '学习');
    await putValue(DATABASE_STORES.collocationAudio, {
      version: 1, key: collocationId, word: '学习', text: '学习汉语', signature: 'sig',
      audio: new Blob([collocationBytes], { type: 'audio/mpeg' }),
      generation: { provider: 'azure-speech', model: 'azure-neural', voice: 'zh-CN-YunxiNeural', generatedAt: '2026-10-01T00:00:00.000Z', mimeType: 'audio/mpeg', characterCount: 4 },
    }, collocationId);
    await putValue(DATABASE_STORES.tutorExplanations, {
      version: 1, id: tutorId, targetWord: '学习', targetPinyin: 'xuéxí', comparisonWords: ['练习'],
      explanationZh: '“学习”和“练习”很像，但“学习”更像是在获取新的知识，而“练习”是把已经知道的东西反复做熟。',
      huamianZh: '书本与反复书写的练习本', generatedAt: '2026-10-01T00:00:00.000Z', hasAudio: true, audioKey: tutorId,
    }, tutorId);
    await putValue(DATABASE_STORES.tutorAudio, {
      version: 1, key: tutorId, audio: new Blob([tutorBytes], { type: 'audio/mpeg' }), mimeType: 'audio/mpeg',
      durationSeconds: 12, source: 'azure-speech', voice: 'zh-CN-YunxiNeural', generatedAt: '2026-10-01T00:00:00.000Z',
    }, tutorId);

    const referenceBytes = new Uint8Array([5, 5, 5, 5, 5]);
    const referenceBlob = new Blob([referenceBytes], { type: 'audio/mpeg' });
    const referenceSha = await sha256Hex(referenceBlob);
    const baseReference = createSentenceReference({
      word: '学习',
      sentence: {
        text: '我每天学习汉语。',
        normalizedText: '我每天学习汉语.',
        translation: 'Estudio chino todos los días.',
        start: 10,
        end: 14,
        words: ['我', '每天', '学习', '汉语'],
        audioStart: 9.85,
        audioEnd: 14.3,
      },
      session: {
        sessionId: 'historia::学习',
        sessionName: '学习',
        libraryId: 'biblioteca-test',
        folderPath: 'Importado/学习',
      },
      now: '2026-10-01T00:00:00.000Z',
    });
    const referenceTts = buildReferenceAudioRecord({
      reference: baseReference,
      generated: { audio: referenceBlob, provider: 'elevenlabs', voice: 'voz', model: 'eleven_v3', characterCount: 8 },
      durationSeconds: 1.5,
      sha256: referenceSha,
      now: '2026-10-01T01:00:00.000Z',
    });
    const sentenceReference = {
      ...baseReference,
      audio: {
        kind: 'tts' as const,
        key: referenceTts.key,
        provider: referenceTts.provider,
        voice: referenceTts.voice,
        model: referenceTts.model,
        mimeType: referenceTts.mimeType,
        bytes: referenceTts.bytes,
        durationSeconds: referenceTts.durationSeconds,
        sha256: referenceTts.sha256,
        generatedAt: referenceTts.generatedAt,
      },
    };
    await putValue(DATABASE_STORES.wordReferences, sentenceReference, sentenceReference.id);
    await putValue(DATABASE_STORES.referenceAudio, referenceTts, referenceTts.key);

    const createProgress: Array<{ done: number; total: number }> = [];
    const { blob, summary, cleanup } = await createEnrichmentBackup(dictionary, (done, total) => createProgress.push({ done, total }));
    expect(blob.type).toBe('application/zip');
    expect(summary.audio).toBe(4);
    expect(summary.tutorExplanations).toBe(1);
    expect(summary.tutorAudio).toBe(1);
    expect(summary.sentences).toBe(1);
    expect(summary.referenceAudio).toBe(1);
    expect(summary.dictionaryWords).toBe(dictionary.size);
    expect(createProgress.length).toBeGreaterThan(0);
    expect(createProgress.at(-1)!.done).toBe(createProgress.at(-1)!.total);

    const file = new File([blob], 'mo-reader-backup.zip', { type: 'application/zip' });
    const verified = await verifyEnrichmentBackup(file);
    expect(verified.audio).toBe(4);
    expect(verified.sentences).toBe(1);
    expect(verified.referenceAudio).toBe(1);
    expect(verified.words).toBeGreaterThan(0);

    // Simulamos pérdida del audio y restauramos desde el ZIP.
    await deleteValue(DATABASE_STORES.insightAudio, '学习');
    await deleteValue(DATABASE_STORES.collocations, '学习');
    await deleteValue(DATABASE_STORES.collocationAudio, collocationId);
    await deleteValue(DATABASE_STORES.tutorExplanations, tutorId);
    await deleteValue(DATABASE_STORES.tutorAudio, tutorId);
    await deleteValue(DATABASE_STORES.wordReferences, sentenceReference.id);
    await deleteValue(DATABASE_STORES.referenceAudio, referenceTts.key);
    expect(await readValue(DATABASE_STORES.insightAudio, '学习')).toBeUndefined();

    const restoreProgress: Array<{ done: number; total: number }> = [];
    const restored = await restoreEnrichmentBackup(file, (done, total) => restoreProgress.push({ done, total }));
    expect(restored.audio).toBe(4);
    expect(restored.sentences).toBe(1);
    expect(restored.referenceAudio).toBe(1);
    expect(restoreProgress.at(-1)!.done).toBe(restoreProgress.at(-1)!.total);

    const stored = await readValue<Blob>(DATABASE_STORES.insightAudio, '学习');
    expect(stored).toBeInstanceOf(Blob);
    expect([...new Uint8Array(await stored!.arrayBuffer())]).toEqual([...audioBytes]);

    const restoredRecord = await readValue<{ favorite: boolean }>(DATABASE_STORES.wordRecords, '学习');
    expect(restoredRecord?.favorite).toBe(true);

    const restoredSet = await readValue<{ items: unknown[] }>(DATABASE_STORES.collocations, '学习');
    expect(restoredSet?.items).toHaveLength(1);
    const restoredCollocation = await readValue<{ audio: Blob }>(DATABASE_STORES.collocationAudio, collocationId);
    expect(restoredCollocation).toBeInstanceOf(Object);
    expect([...new Uint8Array(await restoredCollocation!.audio.arrayBuffer())]).toEqual([...collocationBytes]);

    const restoredTutor = await readValue<{ targetWord: string }>(DATABASE_STORES.tutorExplanations, tutorId);
    expect(restoredTutor?.targetWord).toBe('学习');
    const restoredTutorAudio = await readValue<{ audio: Blob }>(DATABASE_STORES.tutorAudio, tutorId);
    expect([...new Uint8Array(await restoredTutorAudio!.audio.arrayBuffer())]).toEqual([...tutorBytes]);

    const restoredReference = await readValue<{ audio: { kind: string; key?: string } }>(DATABASE_STORES.wordReferences, sentenceReference.id);
    expect(restoredReference?.audio.kind).toBe('tts');
    expect(restoredReference?.audio.key).toBe(referenceTts.key);
    const restoredReferenceAudio = await readValue<{ audio: Blob }>(DATABASE_STORES.referenceAudio, referenceTts.key);
    expect([...new Uint8Array(await restoredReferenceAudio!.audio.arrayBuffer())]).toEqual([...referenceBytes]);

    await cleanup();
  });

  it('incluye conversaciones, turnos y uso de tokens en el backup', async () => {
    const dictionary = parseDictionaryText(bundledLexiconText);
    const thread: InteractThread = {
      version: 1,
      id: 'conversacion-backup',
      title: 'Conversación de prueba',
      createdAt: '2026-11-28T10:00:00.000Z',
      updatedAt: '2026-11-28T10:05:00.000Z',
      severity: 'normal',
      role: 'chat',
      turns: [{
        id: 'turno-1',
        createdAt: '2026-11-28T10:00:00.000Z',
        input: '你好',
        severity: 'normal',
        status: 'ready',
        correction: { version: 2, intent: 'practice', issues: [], variants: [{ id: 'clear', label: '简洁自然', text: '你好。', pinyin: '', edits: [] }] },
        reply: { zh: '你好！', es: '¡Hola!' },
        generation: {
          correctionModel: 'deepseek/deepseek-v4.1-flash',
          replyModel: 'tencent/hy3',
          correctionUsage: { totalTokens: 120, costUsd: 0.0002 },
          replyUsage: { totalTokens: 30, costUsd: 0.0001 },
        },
      }],
    };
    await saveInteractThread(thread);

    const { blob, summary, cleanup } = await createEnrichmentBackup(dictionary);
    expect(summary.conversations).toBe(1);
    expect(summary.turns).toBe(1);
    expect(summary.tokens).toBe(150);
    expect(summary.costUsd).toBeCloseTo(0.0003, 6);

    await deleteInteractThread(thread.id);
    expect(await loadInteractThread(thread.id)).toBeNull();

    const file = new File([blob], 'mo-reader-backup.zip', { type: 'application/zip' });
    await restoreEnrichmentBackup(file);
    const restored = await loadInteractThread(thread.id);
    expect(restored?.turns).toHaveLength(1);
    expect(restored?.turns[0].reply?.zh).toBe('你好！');
    expect(restored?.turns[0].generation?.replyUsage?.totalTokens).toBe(30);
    await cleanup();
  });

  it('rechaza un archivo que no es un backup válido antes de escribir', async () => {
    const badFile = new File([new Uint8Array([1, 2, 3, 4, 5])], 'no-es-un-backup.zip');
    await expect(verifyEnrichmentBackup(badFile)).rejects.toThrow();
    await expect(restoreEnrichmentBackup(badFile)).rejects.toThrow();
  });

  it('al restaurar, conserva la ficha más reciente y no la pisa con una antigua', async () => {
    const dictionary = parseDictionaryText(bundledLexiconText);
    const older = { ...insight, generation: { ...insight.generation, generatedAt: '2026-10-01T00:00:00.000Z' } };
    await putValue(DATABASE_STORES.wordInsights, older, '学习');
    const { blob, cleanup } = await createEnrichmentBackup(dictionary);
    // El dispositivo ya tiene una ficha más nueva que la del backup.
    const newer = { ...insight, generation: { ...insight.generation, generatedAt: '2026-12-01T00:00:00.000Z' } };
    await putValue(DATABASE_STORES.wordInsights, newer, '学习');

    await restoreEnrichmentBackup(new File([blob], 'b.zip', { type: 'application/zip' }));
    const after = await readValue<{ generation: { generatedAt: string } }>(DATABASE_STORES.wordInsights, '学习');
    expect(after?.generation.generatedAt).toBe('2026-12-01T00:00:00.000Z');
    await cleanup();
  });
});
