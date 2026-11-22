import { describe, expect, it } from 'vitest';
import { referenceAudioKey, referenceAudioSignature } from '../src/domain/reference-audio';
import type { SentenceUnit } from '../src/domain/sentence-units';
import { stableHash } from '../src/domain/stable-hash';
import {
  createSentenceReference,
  isSentenceReference,
  mergeReferenceLists,
  mergeSentenceReferences,
  removeWordFromReference,
  sentenceReferenceId,
  type SentenceReference,
} from '../src/domain/word-references';

function sentence(overrides: Partial<SentenceUnit> = {}): SentenceUnit {
  return {
    text: '这就是所谓的「新型啃老」现象。',
    normalizedText: '这就是所谓的"新型啃老"现象.',
    translation: 'Este es el llamado fenómeno…',
    start: 10,
    end: 14,
    words: ['这', '就是', '所谓', '的', '新型', '啃老', '现象'],
    audioStart: 9.85,
    audioEnd: 14.3,
    ...overrides,
  };
}

const session = {
  sessionId: 'sesion-uno',
  sessionName: '新型啃老',
  libraryId: 'biblioteca-a',
  folderPath: '02 - Economía/Sesiones derivadas/新型啃老',
};

function reference(overrides: Partial<SentenceReference> = {}): SentenceReference {
  const base = createSentenceReference({ word: '啃老', sentence: sentence(), session, now: '2026-11-22T10:00:00.000Z' });
  return { ...base, ...overrides };
}

describe('hash estable', () => {
  it('devuelve siempre el mismo valor', () => {
    expect(stableHash('啃老')).toBe(stableHash('啃老'));
    expect(stableHash('啃老')).not.toBe(stableHash('养老'));
    expect(sentenceReferenceId('这就是所谓的"新型啃老"现象.')).toHaveLength(14);
  });
});

describe('clave del audio TTS', () => {
  it('comparte audio para la misma oración y voz', () => {
    const left = referenceAudioKey({ text: '你好。', provider: 'elevenlabs', voice: 'voz-1', model: 'eleven_v3' });
    const right = referenceAudioKey({ text: ' 你好. ', provider: 'elevenlabs', voice: 'voz-1', model: 'eleven_v3' });
    expect(left).toBe(right);
  });

  it('cambia si cambia la voz o el proveedor', () => {
    const base = referenceAudioSignature({ text: '你好。', provider: 'elevenlabs', voice: 'voz-1', model: 'eleven_v3' });
    expect(referenceAudioSignature({ text: '你好。', provider: 'elevenlabs', voice: 'voz-2', model: 'eleven_v3' })).not.toBe(base);
    expect(referenceAudioSignature({ text: '你好。', provider: 'azure-speech', voice: 'voz-1', model: 'eleven_v3' })).not.toBe(base);
  });
});

describe('referencias de oraciones', () => {
  it('crea una referencia con palabra, apariciones, fuente y audio de sesión', () => {
    const created = createSentenceReference({ word: '啃老', sentence: sentence(), session, now: '2026-11-22T10:00:00.000Z' });

    expect(created.id).toBe(sentenceReferenceId(sentence().normalizedText));
    expect(created.words).toEqual(['啃老']);
    expect(created.occurrences).toEqual({ 啃老: 1 });
    expect(created.sources).toHaveLength(1);
    expect(created.sources[0]).toMatchObject({ sessionId: 'sesion-uno', start: 10, end: 14, audioStart: 9.85, audioEnd: 14.3 });
    expect(created.audio).toEqual({ kind: 'session' });
    expect(created.createdAt).toBe('2026-11-22T10:00:00.000Z');
  });

  it('cuenta todas las apariciones dentro de la oración', () => {
    const created = createSentenceReference({
      word: '啃老',
      sentence: sentence({ words: ['啃老', '啃老', '啃老'], text: '啃老啃老啃老。', normalizedText: '啃老啃老啃老.' }),
      session,
      now: '2026-11-22T10:00:00.000Z',
    });
    expect(created.occurrences).toEqual({ 啃老: 3 });
  });

  it('fusiona la misma oración sin duplicar y añade la nueva fuente', () => {
    const left = reference();
    const right = reference({
      id: left.id,
      words: ['啃老', '现象'],
      occurrences: { 啃老: 2, 现象: 1 },
      sources: [{
        sessionId: 'sesion-dos',
        sessionName: 'Otra sesión',
        libraryId: 'biblioteca-b',
        folderPath: '05 - Psicología/Importado/Otra sesión',
        start: 20,
        end: 24,
        lastSeenAt: '2026-11-23T10:00:00.000Z',
      }],
      updatedAt: '2026-11-23T10:00:00.000Z',
    });

    const merged = mergeSentenceReferences(left, right);
    expect(merged.words).toEqual(['啃老', '现象']);
    expect(merged.occurrences).toEqual({ 啃老: 2, 现象: 1 });
    expect(merged.sources).toHaveLength(2);
    expect(merged.sources[0].sessionId).toBe('sesion-dos');
    expect(merged.updatedAt).toBe('2026-11-23T10:00:00.000Z');
  });

  it('conserva una sola fuente por sesión y se queda con la más reciente', () => {
    const left = reference({
      sources: [{
        sessionId: 'sesion-repetida',
        sessionName: 'Sesión repetida',
        libraryId: 'biblioteca-a',
        folderPath: 'Importado/Sesión repetida',
        start: 1,
        end: 2,
        lastSeenAt: '2026-11-22T10:00:00.000Z',
      }],
    });
    const right = reference({
      sources: [{
        sessionId: 'sesion-repetida',
        sessionName: 'Sesión repetida',
        libraryId: 'biblioteca-a',
        folderPath: 'Importado/Sesión repetida',
        start: 5,
        end: 6,
        lastSeenAt: '2026-11-23T10:00:00.000Z',
      }],
    });

    const merged = mergeSentenceReferences(left, right);
    expect(merged.sources).toHaveLength(1);
    expect(merged.sources[0].start).toBe(5);
  });

  it('conserva el TTS existente y el más reciente gana', () => {
    const tts = {
      kind: 'tts' as const,
      key: 'tts-1',
      provider: 'elevenlabs' as const,
      voice: 'voz-1',
      model: 'eleven_v3',
      mimeType: 'audio/mpeg',
      bytes: 1234,
      durationSeconds: 4.2,
      sha256: 'abc',
      generatedAt: '2026-11-23T10:00:00.000Z',
    };
    const left = reference({ audio: tts });
    const right = reference({ audio: { kind: 'session' }, updatedAt: '2026-11-24T10:00:00.000Z' });
    expect(mergeSentenceReferences(left, right).audio).toEqual(tts);

    const newer = { ...tts, key: 'tts-2', generatedAt: '2026-11-25T10:00:00.000Z' };
    expect(mergeSentenceReferences(left, reference({ audio: newer })).audio).toEqual(newer);
  });

  it('fusiona listas de bibliotecas distintas sin perder referencias', () => {
    const first = reference({ id: 'oracion-a', text: '句子甲。', normalizedText: '句子甲.' });
    const second = reference({ id: 'oracion-b', text: '句子乙。', normalizedText: '句子乙.' });

    const merged = mergeReferenceLists([first], [second]);
    expect(merged.map((item) => item.id).sort()).toEqual(['oracion-a', 'oracion-b']);
  });

  it('quita una palabra y elimina la referencia cuando ya no queda ninguna', () => {
    const left = reference({ words: ['啃老', '现象'], occurrences: { 啃老: 1, 现象: 1 } });
    const without = removeWordFromReference(left, '啃老');
    expect(without?.words).toEqual(['现象']);
    expect(without?.occurrences).toEqual({ 现象: 1 });
    expect(removeWordFromReference(left, '现象')).not.toBeNull();
    expect(removeWordFromReference(reference({ words: ['啃老'], occurrences: { 啃老: 1 } }), '啃老')).toBeNull();
  });

  it('valida el registro completo', () => {
    expect(isSentenceReference(reference())).toBe(true);
    expect(isSentenceReference({ ...reference(), words: '啃老' })).toBe(false);
    expect(isSentenceReference({ ...reference(), audio: { kind: 'tts' } })).toBe(false);
    expect(isSentenceReference({ ...reference(), sources: [{}] })).toBe(false);
  });
});
