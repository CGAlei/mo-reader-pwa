import 'fake-indexeddb/auto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { isReferenceAudioRecord, referenceAudioKey } from '../src/domain/reference-audio';
import type { SentenceUnit } from '../src/domain/sentence-units';
import { createSentenceReference } from '../src/domain/word-references';
import {
  audioDurationSeconds,
  buildReferenceAudioRecord,
  sha256Hex,
} from '../src/services/reference-audio-generation';
import {
  deleteOrphanedReferenceAudio,
  deleteReferenceAudio,
  listReferenceAudio,
  loadReferenceAudio,
  saveReferenceAudio,
} from '../src/services/reference-audio-storage';
import type { PreferredTtsResult } from '../src/services/tts-fallback';
import { loadReference, saveReferences, updateReferenceAudio } from '../src/services/word-references-storage';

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

function unit(text = '这就是所谓的「新型啃老」现象。'): SentenceUnit {
  return {
    text,
    normalizedText: '这就是所谓的"新型啃老"现象.',
    start: 10,
    end: 14,
    words: ['这', '就是', '所谓', '的', '新型', '啃老', '现象'],
    audioStart: 9.85,
    audioEnd: 14.3,
  };
}

function makeReference(id = 'oracion-audio-1') {
  return createSentenceReference({
    word: '啃老',
    sentence: unit(),
    session: {
      sessionId: id,
      sessionName: 'Sesión de audio',
      libraryId: 'biblioteca-test',
      folderPath: `Importado/${id}`,
    },
    now: '2026-11-22T10:00:00.000Z',
  });
}

function generated(audio: Blob, overrides: Partial<PreferredTtsResult> = {}): PreferredTtsResult {
  return {
    audio,
    provider: 'elevenlabs',
    voice: 'voz-1',
    model: 'eleven_v3',
    characterCount: 12,
    ...overrides,
  };
}

describe('registro de audio TTS', () => {
  it('construye un registro completo con clave compartida', () => {
    const reference = makeReference();
    const audio = new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'audio/mpeg' });
    const record = buildReferenceAudioRecord({
      reference,
      generated: generated(audio),
      durationSeconds: 4.2,
      sha256: 'abc123',
      now: '2026-11-22T11:00:00.000Z',
    });

    expect(record.key).toBe(referenceAudioKey({ text: reference.text, provider: 'elevenlabs', voice: 'voz-1', model: 'eleven_v3' }));
    expect(record.sentenceId).toBe(reference.id);
    expect(record.bytes).toBe(4);
    expect(record.durationSeconds).toBe(4.2);
    expect(record.status).toBe('complete');
    expect(isReferenceAudioRecord(record)).toBe(true);
  });

  it('rechaza audios vacíos o registros incompletos', () => {
    const reference = makeReference();
    const empty = buildReferenceAudioRecord({
      reference,
      generated: generated(new Blob([], { type: 'audio/mpeg' })),
      durationSeconds: 1,
      sha256: 'abc',
    });
    expect(isReferenceAudioRecord(empty)).toBe(false);

    const valid = buildReferenceAudioRecord({
      reference,
      generated: generated(new Blob([new Uint8Array([1])], { type: 'audio/mpeg' })),
      durationSeconds: 1,
      sha256: 'abc',
    });
    expect(isReferenceAudioRecord({ ...valid, status: 'loading' })).toBe(false);
  });

  it('calcula SHA-256 de forma estable', async () => {
    expect(await sha256Hex(new Blob(['hello']))).toBe('2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824');
  });

  it('no puede validar duración sin AudioContext', async () => {
    await expect(audioDurationSeconds(new Blob([new Uint8Array([1])]))).rejects.toThrow(/navegador/);
  });
});

describe('almacenamiento del audio TTS', () => {
  it('guarda, recupera, lista y elimina un audio válido', async () => {
    const reference = makeReference('oracion-audio-2');
    const audio = new Blob([new Uint8Array([9, 8, 7])], { type: 'audio/mpeg' });
    const record = buildReferenceAudioRecord({
      reference,
      generated: generated(audio, { voice: 'voz-2' }),
      durationSeconds: 3,
      sha256: 'def456',
      now: '2026-11-22T11:00:00.000Z',
    });

    await saveReferenceAudio(record);
    const loaded = await loadReferenceAudio(record.key);
    expect(loaded?.audio.size).toBe(3);
    expect(loaded?.voice).toBe('voz-2');
    expect((await listReferenceAudio()).some((item) => item.key === record.key)).toBe(true);

    await deleteReferenceAudio(record.key);
    expect(await loadReferenceAudio(record.key)).toBeNull();
  });

  it('elimina audios TTS que ninguna referencia usa', async () => {
    const reference = makeReference('oracion-audio-4');
    const usedAudio = new Blob([new Uint8Array([1, 2])], { type: 'audio/mpeg' });
    const usedRecord = buildReferenceAudioRecord({
      reference,
      generated: generated(usedAudio, { voice: 'voz-4' }),
      durationSeconds: 1,
      sha256: 'usado',
    });
    await saveReferences([{
      ...reference,
      audio: {
        kind: 'tts',
        key: usedRecord.key,
        provider: usedRecord.provider,
        voice: usedRecord.voice,
        model: usedRecord.model,
        mimeType: usedRecord.mimeType,
        bytes: usedRecord.bytes,
        durationSeconds: usedRecord.durationSeconds,
        sha256: usedRecord.sha256,
        generatedAt: usedRecord.generatedAt,
      },
    }]);
    await saveReferenceAudio(usedRecord);

    const orphanAudio = new Blob([new Uint8Array([3, 4])], { type: 'audio/mpeg' });
    const orphanRecord = buildReferenceAudioRecord({
      reference: makeReference('oracion-audio-5'),
      generated: generated(orphanAudio, { voice: 'voz-5' }),
      durationSeconds: 1,
      sha256: 'huerfano',
    });
    await saveReferenceAudio(orphanRecord);

    expect(await deleteOrphanedReferenceAudio()).toBe(1);
    expect(await loadReferenceAudio(orphanRecord.key)).toBeNull();
    expect(await loadReferenceAudio(usedRecord.key)).not.toBeNull();
  });

  it('actualiza el audio de una referencia existente', async () => {
    const reference = makeReference('oracion-audio-3');
    await saveReferences([reference]);

    const updated = await updateReferenceAudio(reference.id, {
      kind: 'tts',
      key: 'tts-key-3',
      provider: 'elevenlabs',
      voice: 'voz-3',
      model: 'eleven_v3',
      mimeType: 'audio/mpeg',
      bytes: 10,
      durationSeconds: 2.5,
      sha256: 'ghi789',
      generatedAt: '2026-11-22T12:00:00.000Z',
    });

    expect(updated?.audio.kind).toBe('tts');
    const stored = await loadReference(reference.id);
    expect(stored?.audio.kind).toBe('tts');
    expect(stored?.audio.kind === 'tts' ? stored.audio.key : '').toBe('tts-key-3');
  });
});
