import { describe, expect, it } from 'vitest';
import { parseBackupManifest } from '../src/services/enrichment-backup';
import { DEFAULT_AI_SETTINGS } from '../src/domain/enrichment';
import bundledLexiconText from '../src/assets/lexicon-core.v1.jsonl?raw';
import { parseDictionaryText } from '../src/domain/dictionary-parser';
import { dictionaryToLexicalEntries } from '../src/services/dictionary-backup';
import { createSentenceReference } from '../src/domain/word-references';

const insight = {
  version: 2,
  word: '进行',
  pinyin: 'jìnxíng',
  explanationZh: '这个词表示开始并持续做某件事，在日常生活和正式表达中都很常见，值得学习和记忆。',
  examples: [{ zh: '会议正在进行。', pinyin: 'Huìyì zhèngzài jìnxíng.' }, { zh: '我们继续进行讨论。', pinyin: 'Wǒmen jìxù jìnxíng tǎolùn.' }],
  usage: { frequency: 'frecuente', memorize: true, preferredAlternativeZh: null },
  generation: { provider: 'openrouter', model: 'qwen/qwen3-8b', promptVersion: 2, generatedAt: '2026-09-01T00:00:00.000Z' },
};

describe('backup de contenido enriquecido', () => {
  it('acepta un manifiesto compatible y legible', () => {
    const parsed = parseBackupManifest({ app: 'mo-reader-pwa', version: 1, exportedAt: '2026-09-01T00:00:00.000Z', insights: [insight], events: [], audio: [] });
    expect(parsed.insights[0].word).toBe('进行');
  });

  it('conserva alternativesZh de la ficha para el mapa mental', () => {
    const withAlternatives = { ...insight, alternativesZh: ['继续', '开展'] };
    const parsed = parseBackupManifest({ app: 'mo-reader-pwa', version: 1, exportedAt: '2026-09-01T00:00:00.000Z', insights: [withAlternatives], events: [], audio: [] });
    expect(parsed.insights[0].alternativesZh).toEqual(['继续', '开展']);
  });

  it('normaliza un backup anterior sin exigir los nuevos registros', () => {
    const parsed = parseBackupManifest({ app: 'mo-reader-pwa', version: 1, exportedAt: '2026-09-01T00:00:00.000Z', insights: [insight], events: [], audio: [] });
    expect(parsed.version).toBe(17);
    expect(parsed.records).toEqual([]);
  });

  it('recupera backups antiguos aunque una explicación tenga el pinyin vacío', () => {
    const legacyInsight = { ...insight, word: '复苏', pinyin: '' };
    const parsed = parseBackupManifest({ app: 'mo-reader-pwa', version: 2, exportedAt: '2026-09-01T00:00:00.000Z', insights: [legacyInsight], events: [], audio: [], records: [{ version: 1, word: '复苏', pinyin: '', meaning: 'recuperación', firstSeenAt: '2026-09-01T00:00:00.000Z', lastSeenAt: '2026-09-01T00:00:00.000Z', tapCount: 1, longPressCount: 1, insightGenerationCount: 1, audioPlayCount: 0, interestScore: 8, favorite: false, hasInsight: true, hasAudio: false, sessionIds: [] }], readerState: { progress: {}, preferences: {}, lastSessionId: null }, aiSettings: DEFAULT_AI_SETTINGS });
    expect(parsed.records[0].word).toBe('复苏');
    expect(parsed.version).toBe(17);
  });

  it('conserva colección, progreso y configuración en la versión nueva', () => {
    const record = { version: 1, word: '进行', pinyin: 'jìnxíng', meaning: 'realizar', firstSeenAt: '2026-09-01T00:00:00.000Z', lastSeenAt: '2026-09-02T00:00:00.000Z', tapCount: 2, longPressCount: 1, insightGenerationCount: 1, audioPlayCount: 1, interestScore: 11, favorite: true, hasInsight: true, hasAudio: true, sessionIds: ['lesson'] };
    const parsed = parseBackupManifest({ app: 'mo-reader-pwa', version: 2, exportedAt: '2026-09-02T00:00:00.000Z', insights: [insight], events: [], audio: [], records: [record], readerState: { progress: {}, preferences: {}, lastSessionId: null }, aiSettings: DEFAULT_AI_SETTINGS });
    expect(parsed.records[0].favorite).toBe(true);
    expect(parsed.aiSettings?.azureVoice).toBe('zh-CN-Yunxi:DragonHDFlashLatestNeural');
  });

  it('conserva etiquetas y estado de organización en backup v3', () => {
    const record = { version: 2, word: '进行', pinyin: 'jìnxíng', meaning: 'realizar', firstSeenAt: '2026-09-01T00:00:00.000Z', lastSeenAt: '2026-09-02T00:00:00.000Z', tapCount: 2, longPressCount: 1, insightGenerationCount: 1, audioPlayCount: 1, interestScore: 11, favorite: false, tags: ['lección 3'], collectionStatus: 'archived', statusChangedAt: '2026-09-03T00:00:00.000Z', hasInsight: true, hasAudio: true, sessionIds: ['lesson'] };
    const parsed = parseBackupManifest({ app: 'mo-reader-pwa', version: 3, exportedAt: '2026-09-03T00:00:00.000Z', insights: [insight], events: [], audio: [], records: [record], readerState: { progress: {}, preferences: {}, lastSessionId: null }, aiSettings: DEFAULT_AI_SETTINGS });
    expect(parsed.records[0].tags).toEqual(['lección 3']);
    expect(parsed.records[0].collectionStatus).toBe('archived');
  });

  it('conserva tarjetas, historial y preferencias de repaso en backup v4', () => {
    const srs = {
      cards: [{ version: 1, word: '进行', enrolledAt: '2026-09-03T00:00:00.000Z', active: true, card: { due: '2026-09-04T00:00:00.000Z', stability: 1, difficulty: 5, elapsedDays: 0, scheduledDays: 1, learningSteps: 0, reps: 1, lapses: 0, state: 2 } }],
      logs: [{ version: 1, id: 'review-1', word: '进行', rating: 'good', reviewedAt: '2026-09-03T00:00:00.000Z', previousDue: '2026-09-03T00:00:00.000Z', nextDue: '2026-09-04T00:00:00.000Z', scheduledDays: 1, state: 2 }],
      settings: { version: 1, requestRetention: 0.9, sessionSize: 10, group: 'recent:7d', order: 'due' },
    };
    const parsed = parseBackupManifest({ app: 'mo-reader-pwa', version: 4, exportedAt: '2026-09-03T00:00:00.000Z', insights: [], events: [], audio: [], records: [], readerState: { progress: {}, preferences: {}, lastSessionId: null }, aiSettings: DEFAULT_AI_SETTINGS, srs });
    expect(parsed.srs?.cards[0].word).toBe('进行');
    expect(parsed.srs?.logs[0].rating).toBe('good');
    expect(parsed.srs?.settings.group).toBe('recent:7d');
  });

  it('acepta un backup transitorio v5 sin incorporar el core estático', () => {
    const parsed = parseBackupManifest({ app: 'mo-reader-pwa', version: 5, exportedAt: '2026-09-05T00:00:00.000Z', insights: [], events: [], audio: [], records: [], readerState: { progress: {}, preferences: {}, lastSessionId: null }, aiSettings: DEFAULT_AI_SETTINGS, srs: { cards: [], logs: [], settings: { version: 1, requestRetention: 0.9, sessionSize: 10, group: 'all', order: 'due' } }, lexicon: { path: 'dictionary/lexicon-core.v1.jsonl', schemaVersion: 1, entryCount: 2, sha256: 'abc123' } });
    expect(parsed.version).toBe(17);
  });

  it('conserva una definición local generada dentro del único JSON v6', () => {
    const record = { version: 2, word: '新词', pinyin: 'xīn cí', meaning: 'palabra nueva / neologismo', firstSeenAt: '2026-09-05T00:00:00.000Z', lastSeenAt: '2026-09-05T00:00:00.000Z', tapCount: 0, longPressCount: 1, insightGenerationCount: 0, audioPlayCount: 0, interestScore: 3, favorite: false, tags: [], collectionStatus: 'active', partOfSpeech: [], semanticTags: [], relatedWords: [], hasInsight: false, hasAudio: false, sessionIds: [], lexicalStatus: 'provisional', lexicalProvider: 'openrouter', lexicalModel: 'qwen/qwen3-8b', lexicalGeneratedAt: '2026-09-05T00:00:00.000Z' };
    const parsed = parseBackupManifest({ app: 'mo-reader-pwa', version: 6, exportedAt: '2026-09-05T00:00:00.000Z', insights: [], events: [], audio: [], records: [record], readerState: { progress: {}, preferences: {}, lastSessionId: null }, aiSettings: DEFAULT_AI_SETTINGS, srs: { cards: [], logs: [], settings: { version: 1, requestRetention: 0.9, sessionSize: 10, group: 'all', order: 'due' } } });
    expect(parsed.records[0]).toMatchObject({ word: '新词', pinyin: 'xīn cí', meaning: 'palabra nueva / neologismo', lexicalStatus: 'provisional', lexicalProvider: 'openrouter' });
  });

  it('incluye y valida las 7.269 palabras dentro del único JSON v7', () => {
    const dictionary = { version: 1, entries: dictionaryToLexicalEntries(parseDictionaryText(bundledLexiconText)) };
    const parsed = parseBackupManifest({ app: 'mo-reader-pwa', version: 7, exportedAt: '2026-09-06T00:00:00.000Z', insights: [], events: [], audio: [], records: [], readerState: { progress: {}, preferences: {}, lastSessionId: null }, aiSettings: DEFAULT_AI_SETTINGS, srs: { cards: [], logs: [], settings: { version: 1, requestRetention: 0.9, sessionSize: 10, group: 'all', order: 'due' } }, dictionary });
    expect(parsed.dictionary?.entries).toHaveLength(7_269);
  });

  it('incorpora el estado de escucha en v8 y mantiene v7 compatible', () => {
    const dictionary = { version: 1, entries: dictionaryToLexicalEntries(parseDictionaryText(bundledLexiconText)) };
    const listening = { version: 1, settings: { version: 1, group: 'favorites', period: '30d', order: 'recent', direction: 'desc', sessionSize: 20, timerMinutes: 30 }, current: null, history: [] };
    const parsed = parseBackupManifest({ app: 'mo-reader-pwa', version: 8, exportedAt: '2026-09-07T00:00:00.000Z', insights: [], events: [], audio: [], records: [], readerState: { progress: {}, preferences: {}, lastSessionId: null }, aiSettings: DEFAULT_AI_SETTINGS, srs: { cards: [], logs: [], settings: { version: 1, requestRetention: 0.9, sessionSize: 10, group: 'all', order: 'due' } }, dictionary, listening });
    expect(parsed.version).toBe(17);
    expect(parsed.listening?.settings.group).toBe('favorites');
    const legacy = parseBackupManifest({ app: 'mo-reader-pwa', version: 7, exportedAt: '2026-09-06T00:00:00.000Z', insights: [], events: [], audio: [], records: [], readerState: { progress: {}, preferences: {}, lastSessionId: null }, aiSettings: DEFAULT_AI_SETTINGS, srs: { cards: [], logs: [], settings: { version: 1, requestRetention: 0.9, sessionSize: 10, group: 'all', order: 'due' } }, dictionary });
    expect(legacy.listening).toBeNull();
  });

  it('conserva una escucha previa de sesión y la nueva preferencia en el backup actual', () => {
    const dictionary = { version: 1, entries: dictionaryToLexicalEntries(parseDictionaryText(bundledLexiconText)) };
    const listeningSession = { version: 1, id: 'preview-1', words: ['学习'], currentIndex: 0, currentTime: 12, playedWords: [], settings: { version: 1, group: 'all', period: 'all', order: 'recent', direction: 'asc', sessionSize: 0, timerMinutes: 0 }, startedAt: '2026-09-11T00:00:00.000Z', updatedAt: '2026-09-11T00:01:00.000Z', status: 'paused', sourceSessionId: 'lesson-1', sourceSessionName: 'Lección 1' };
    const listening = { version: 3, settings: { version: 1, group: 'all', period: '30d', order: 'recent', direction: 'desc', sessionSize: 20, timerMinutes: 30 }, current: null, sessionPreview: listeningSession, history: [], exposureEvents: [] };
    const parsed = parseBackupManifest({ app: 'mo-reader-pwa', version: 9, exportedAt: '2026-09-11T00:00:00.000Z', insights: [], events: [], audio: [], records: [], readerState: { progress: {}, preferences: { sessionListeningPreview: true }, lastSessionId: null }, aiSettings: DEFAULT_AI_SETTINGS, srs: { cards: [], logs: [], settings: { version: 1, requestRetention: 0.9, sessionSize: 10, group: 'all', order: 'due' } }, dictionary, listening });
    expect(parsed.readerState?.preferences.sessionListeningPreview).toBe(true);
    expect(parsed.listening?.sessionPreview?.sourceSessionId).toBe('lesson-1');
    expect(parsed.listening?.sessionPreview?.currentTime).toBe(12);
  });

  it('valida metadatos de audio contextual en backup v11', () => {
    const dictionary = { version: 1, entries: dictionaryToLexicalEntries(parseDictionaryText(bundledLexiconText)) };
    const listening = { version: 3, settings: { version: 1, group: 'all', period: '30d', order: 'recent', direction: 'desc', sessionSize: 20, timerMinutes: 30 }, current: null, sessionPreview: null, history: [], exposureEvents: [] };
    const contextualAudio = [{
      version: 1,
      explanationKey: '片段\u0000',
      signature: '{"voiceId":"ryan-id"}',
      text: '这是一段需要保存的中文解释。',
      file: 'contextual-audio/0.mp3',
      mimeType: 'audio/mpeg',
      generation: { provider: 'elevenlabs', model: 'eleven_v4', voiceId: 'ryan-id', voiceName: 'Ryan', profile: 'teacher', stability: 0.45, similarity: 0.8, generatedAt: '2026-09-30T00:00:00.000Z', mimeType: 'audio/mpeg', characterCount: 15 },
    }];
    const parsed = parseBackupManifest({ app: 'mo-reader-pwa', version: 11, exportedAt: '2026-09-30T00:00:00.000Z', insights: [], events: [], audio: [], records: [], readerState: { progress: {}, preferences: {}, lastSessionId: null }, aiSettings: DEFAULT_AI_SETTINGS, srs: { cards: [], logs: [], settings: { version: 1, requestRetention: 0.9, sessionSize: 10, group: 'all', order: 'due' } }, dictionary, listening, contextualExplanations: [], contextualAudio });
    expect(parsed.contextualAudio).toHaveLength(1);
    expect(parsed.contextualAudio[0].generation.voiceId).toBe('ryan-id');
    expect(parsed.contextualActivity).toEqual([]);
  });

  it('incluye vistas y reproducciones contextuales en backup v12', () => {
    const dictionary = { version: 1, entries: dictionaryToLexicalEntries(parseDictionaryText(bundledLexiconText)) };
    const listening = { version: 3, settings: { version: 1, group: 'all', period: '30d', order: 'recent', direction: 'desc', sessionSize: 20, timerMinutes: 30 }, current: null, sessionPreview: null, history: [], exposureEvents: [] };
    const contextualActivity = [{ version: 1, explanationKey: '片段\u0000', viewCount: 5, audioPlayCount: 3, lastViewedAt: '2026-09-30T10:00:00.000Z', lastPlayedAt: '2026-09-30T11:00:00.000Z' }];
    const parsed = parseBackupManifest({ app: 'mo-reader-pwa', version: 12, exportedAt: '2026-09-30T12:00:00.000Z', insights: [], events: [], audio: [], records: [], readerState: { progress: {}, preferences: {}, lastSessionId: null }, aiSettings: DEFAULT_AI_SETTINGS, srs: { cards: [], logs: [], settings: { version: 1, requestRetention: 0.9, sessionSize: 10, group: 'all', order: 'due' } }, dictionary, listening, contextualExplanations: [], contextualAudio: [], contextualActivity });
    expect(parsed.contextualActivity[0]).toMatchObject({ viewCount: 5, audioPlayCount: 3 });
  });

  it('rechaza versiones o fichas dañadas antes de tocar IndexedDB', () => {
    expect(() => parseBackupManifest({ app: 'mo-reader-pwa', version: 18, insights: [], events: [], audio: [] })).toThrow(/compatible/);
    expect(() => parseBackupManifest({ app: 'mo-reader-pwa', version: 1, insights: [{ version: 2, word: '坏' }], events: [], audio: [] })).toThrow(/dañados/);
  });

  it('valida explicaciones y audios del tutor en backup v14', () => {
    const dictionary = { version: 1, entries: dictionaryToLexicalEntries(parseDictionaryText(bundledLexiconText)) };
    const tutorExplanation = {
      version: 1,
      id: '呈现\u0000展示',
      targetWord: '呈现',
      targetPinyin: 'chéngxiàn',
      comparisonWords: ['展示'],
      explanationZh: '“呈现”常用于客观显现某种状态或趋势，具有自然展现的画面感，与“展示”的主动摆出有所不同。',
      huamianZh: '事物本身状态如画卷般缓缓显现',
      distinctionsEs: 'Presentar un estado de forma natural vs mostrar activamente.',
      generatedAt: '2026-11-02T00:00:00.000Z',
      hasAudio: true,
      audioKey: '呈现\u0000展示',
    };
    const tutorAudio = [{
      version: 1,
      key: '呈现\u0000展示',
      file: 'tutor-audio/%E5%91%88%E7%8E%B0%00%E5%B1%95%E7%A4%BA.mp3',
      mimeType: 'audio/mpeg',
      durationSeconds: 45,
      source: 'external' as const,
      generatedAt: '2026-11-02T00:00:00.000Z',
    }];
    const parsed = parseBackupManifest({
      app: 'mo-reader-pwa',
      version: 14,
      exportedAt: '2026-11-02T00:00:00.000Z',
      insights: [],
      events: [],
      audio: [],
      records: [],
      readerState: { progress: {}, preferences: {}, lastSessionId: null },
      aiSettings: DEFAULT_AI_SETTINGS,
      srs: { cards: [], logs: [], settings: { version: 1, requestRetention: 0.9, sessionSize: 10, group: 'all', order: 'due' } },
      dictionary,
      listening: { version: 3, settings: { version: 1, group: 'all', period: '30d', order: 'recent', direction: 'desc', sessionSize: 20, timerMinutes: 30 }, current: null, sessionPreview: null, history: [], exposureEvents: [] },
      contextualExplanations: [],
      contextualAudio: [],
      contextualActivity: [],
      collocations: [],
      collocationAudio: [],
      collocationActivity: [],
      tutorExplanations: [tutorExplanation],
      tutorAudio,
    });
    expect(parsed.version).toBe(17);
    expect(parsed.tutorExplanations).toHaveLength(1);
    expect(parsed.tutorExplanations[0].targetWord).toBe('呈现');
    expect(parsed.tutorAudio).toHaveLength(1);
    expect(parsed.tutorAudio[0].durationSeconds).toBe(45);
  });

  it('incluye las traducciones locales de sesión en backups v15', () => {
    const dictionary = { version: 1, entries: dictionaryToLexicalEntries(parseDictionaryText(bundledLexiconText)) };
    const translation = {
      version: 1,
      sessionId: 'historia::为什么',
      updatedAt: '2026-11-19T20:00:00.000Z',
      result: { language: 'es', model: 'deepseek/deepseek-v4.1-flash', segments: [{ start: 0, end: 2, text: '我们学习。', translation: 'Estudiamos.' }] },
    };
    const parsed = parseBackupManifest({
      app: 'mo-reader-pwa',
      version: 15,
      exportedAt: '2026-11-19T20:00:00.000Z',
      insights: [], events: [], audio: [], records: [], readerState: { progress: {}, preferences: {}, lastSessionId: null }, aiSettings: DEFAULT_AI_SETTINGS,
      srs: { cards: [], logs: [], settings: { version: 1, requestRetention: 0.9, sessionSize: 10, group: 'all', order: 'due' } }, dictionary,
      listening: { version: 3, settings: { version: 1, group: 'all', period: '30d', order: 'recent', direction: 'desc', sessionSize: 20, timerMinutes: 30 }, current: null, sessionPreview: null, history: [], exposureEvents: [] },
      contextualExplanations: [], contextualAudio: [], contextualActivity: [], collocations: [], collocationAudio: [], collocationActivity: [],
      tutorExplanations: [], tutorAudio: [], sessionTranslations: [translation],
    });
    expect(parsed.sessionTranslations).toHaveLength(1);
    expect(parsed.sessionTranslations[0].sessionId).toBe('historia::为什么');

    expect(() => parseBackupManifest({
      app: 'mo-reader-pwa',
      version: 15,
      exportedAt: '2026-11-19T20:00:00.000Z',
      insights: [], events: [], audio: [], records: [], readerState: { progress: {}, preferences: {}, lastSessionId: null }, aiSettings: DEFAULT_AI_SETTINGS,
      srs: { cards: [], logs: [], settings: { version: 1, requestRetention: 0.9, sessionSize: 10, group: 'all', order: 'due' } }, dictionary,
      listening: { version: 3, settings: { version: 1, group: 'all', period: '30d', order: 'recent', direction: 'desc', sessionSize: 20, timerMinutes: 30 }, current: null, sessionPreview: null, history: [], exposureEvents: [] },
      contextualExplanations: [], contextualAudio: [], contextualActivity: [], collocations: [], collocationAudio: [], collocationActivity: [],
      tutorExplanations: [], tutorAudio: [], sessionTranslations: [{ version: 2 }],
    })).toThrow(/traducciones locales/);
  });

  it('incluye oraciones y audios TTS en backups v16', () => {
    const dictionary = { version: 1, entries: dictionaryToLexicalEntries(parseDictionaryText(bundledLexiconText)) };
    const reference = createSentenceReference({
      word: '啃老',
      sentence: {
        text: '新型啃老现象。',
        normalizedText: '新型啃老现象.',
        translation: 'El nuevo fenómeno de vivir de los padres.',
        start: 10,
        end: 14,
        words: ['新型', '啃老', '现象'],
        audioStart: 9.85,
        audioEnd: 14.3,
      },
      session: {
        sessionId: 'historia::啃老',
        sessionName: '啃老',
        libraryId: 'biblioteca-test',
        folderPath: 'Importado/啃老',
      },
      now: '2026-11-22T10:00:00.000Z',
    });
    const tts = {
      version: 1,
      key: 'tts-key',
      sentenceId: reference.id,
      text: reference.text,
      provider: 'elevenlabs',
      voice: 'voz',
      model: 'eleven_v3',
      mimeType: 'audio/mpeg',
      bytes: 3,
      durationSeconds: 1.2,
      sha256: 'abc',
      generatedAt: '2026-11-22T11:00:00.000Z',
      status: 'complete',
      file: 'reference-audio/tts-key.mp3',
    };
    const base = {
      app: 'mo-reader-pwa',
      version: 16,
      exportedAt: '2026-11-22T12:00:00.000Z',
      insights: [], events: [], audio: [], records: [], readerState: { progress: {}, preferences: {}, lastSessionId: null }, aiSettings: DEFAULT_AI_SETTINGS,
      srs: { cards: [], logs: [], settings: { version: 1, requestRetention: 0.9, sessionSize: 10, group: 'all', order: 'due' } }, dictionary,
      listening: { version: 3, settings: { version: 1, group: 'all', period: '30d', order: 'recent', direction: 'desc', sessionSize: 20, timerMinutes: 30 }, current: null, sessionPreview: null, history: [], exposureEvents: [] },
      contextualExplanations: [], contextualAudio: [], contextualActivity: [], collocations: [], collocationAudio: [], collocationActivity: [],
      tutorExplanations: [], tutorAudio: [], sessionTranslations: [], sentences: [reference], referenceAudio: [tts],
    };
    const parsed = parseBackupManifest(base);
    expect(parsed.sentences).toHaveLength(1);
    expect(parsed.sentences[0].sources[0].audioStart).toBe(9.85);
    expect(parsed.referenceAudio).toHaveLength(1);
    expect(parsed.referenceAudio[0].file).toBe('reference-audio/tts-key.mp3');

    expect(() => parseBackupManifest({ ...base, sentences: [{ ...reference, words: 'roto' }] })).toThrow(/oraciones dañadas/);
    expect(() => parseBackupManifest({ ...base, referenceAudio: [{ ...tts, bytes: 0 }] })).toThrow(/audios TTS dañados/);
  });

  it('rechaza un historial de escucha v8 incompleto', () => {
    const dictionary = { version: 1, entries: dictionaryToLexicalEntries(parseDictionaryText(bundledLexiconText)) };
    expect(() => parseBackupManifest({ app: 'mo-reader-pwa', version: 8, exportedAt: '2026-09-07T00:00:00.000Z', insights: [], events: [], audio: [], records: [], readerState: { progress: {}, preferences: {}, lastSessionId: null }, aiSettings: DEFAULT_AI_SETTINGS, srs: { cards: [], logs: [], settings: { version: 1, requestRetention: 0.9, sessionSize: 10, group: 'all', order: 'due' } }, dictionary, listening: { version: 1, settings: {}, current: null, history: [{ id: 'broken' }] } })).toThrow(/historial de escucha/);
  });
});
