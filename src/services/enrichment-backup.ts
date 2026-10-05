import { strFromU8, strToU8, unzip, zip } from 'fflate';
import type { AiSettings, WordInsight, WordInteractionEvent, WordRecord } from '../domain/enrichment';
import { isRecord, nonEmptyString } from '../domain/guards';
import { DATABASE_STORES, openMoReaderDatabase } from './database';
import { loadAiSettings, normalizeAiSettings, saveAiSettings } from './ai-settings';
import { markBackupComplete } from './backup-status';
import { exportReaderState, restoreReaderState, type ReaderStateBackup } from './persistence';
import { normalizeWordRecord } from './word-records';
import { normalizeSrsSettings, type SrsCardRecord, type SrsReviewLogRecord, type SrsSettings } from '../domain/srs';
import { loadSrsSettings, normalizeSrsCard, saveSrsSettings } from './srs';
import type { DictionaryIndex } from '../domain/models';
import type { LexicalEntryV1 } from '../domain/lexicon';
import { BACKUP_DICTIONARY_KEY, dictionaryToLexicalEntries, parseStoredBackupDictionary, type StoredBackupDictionary } from './dictionary-backup';
import type { ListeningData, ListeningExposureEvent } from '../domain/listening';
import { exportListeningData, normalizeListeningData, restoreListeningData } from './listening';
import type { ContextualExplanation } from '../domain/contextual-explanation';
import type { ContextualAudioRecord } from '../domain/contextual-audio';
import { normalizeContextualActivity, type ContextualExplanationActivity } from '../domain/contextual-library';

const BACKUP_VERSION = 12;
const MANIFEST_NAME = 'mo-reader-backup.json';
const EVENT_TYPES = new Set(['word_tapped', 'word_card_opened', 'lexical_generated', 'insight_requested', 'insight_generated', 'insight_failed', 'audio_requested', 'audio_generated', 'audio_played', 'favorite_changed', 'organization_changed', 'classification_updated']);

interface AudioBackupEntry {
  word: string;
  file: string;
  mimeType: string;
}

interface ContextualAudioBackupEntry extends Omit<ContextualAudioRecord, 'audio'> {
  file: string;
  mimeType: string;
}

interface EnrichmentBackupManifest {
  app: 'mo-reader-pwa';
  version: 12;
  exportedAt: string;
  insights: WordInsight[];
  events: WordInteractionEvent[];
  audio: AudioBackupEntry[];
  records: WordRecord[];
  readerState: ReaderStateBackup | null;
  aiSettings: AiSettings | null;
  srs: { cards: SrsCardRecord[]; logs: SrsReviewLogRecord[]; settings: SrsSettings } | null;
  dictionary: StoredBackupDictionary | null;
  listening: ListeningData | null;
  contextualExplanations: ContextualExplanation[];
  contextualAudio: ContextualAudioBackupEntry[];
  contextualActivity: ContextualExplanationActivity[];
}

export interface EnrichmentBackupSummary {
  words: number;
  dictionaryWords: number;
  audio: number;
  events: number;
  reviews: number;
}

function validContextualExplanation(input: unknown): input is ContextualExplanation {
  if (!isRecord(input) || input.version !== 1 || !nonEmptyString(input.fragment) || (input.targetWord !== null && typeof input.targetWord !== 'string') || !nonEmptyString(input.explanationZh)) return false;
  return isRecord(input.generation) && input.generation.provider === 'openrouter' && Boolean(nonEmptyString(input.generation.model));
}

function validContextualAudio(input: unknown): input is ContextualAudioBackupEntry {
  if (!isRecord(input) || ![1, 2, 3].includes(Number(input.version)) || !nonEmptyString(input.explanationKey) || !nonEmptyString(input.signature) || !nonEmptyString(input.text) || !nonEmptyString(input.file) || !nonEmptyString(input.mimeType) || !isRecord(input.generation)) return false;
  const generation = input.generation;
  const providerValid = generation.provider === 'elevenlabs'
    ? generation.model === 'eleven_v4'
      && ['teacher', 'neutral', 'natural', 'expressive'].includes(String(generation.profile))
      && typeof generation.stability === 'number'
      && generation.stability >= 0
      && generation.stability <= 1
      && typeof generation.similarity === 'number'
      && generation.similarity >= 0
      && generation.similarity <= 1
    : generation.provider === 'azure-speech' && generation.model === 'azure-neural';
  return providerValid
    && Boolean(nonEmptyString(generation.voiceId))
    && typeof generation.voiceName === 'string'
    && typeof generation.characterCount === 'number'
    && generation.characterCount > 0
    && Boolean(nonEmptyString(generation.generatedAt));
}

function validContextualActivity(input: unknown): input is ContextualExplanationActivity {
  if (!isRecord(input) || input.version !== 1 || !nonEmptyString(input.explanationKey)) return false;
  if (!Number.isInteger(input.viewCount) || Number(input.viewCount) < 0 || !Number.isInteger(input.audioPlayCount) || Number(input.audioPlayCount) < 0) return false;
  return (input.lastViewedAt === null || Boolean(nonEmptyString(input.lastViewedAt)))
    && (input.lastPlayedAt === null || Boolean(nonEmptyString(input.lastPlayedAt)));
}

function requestResult<T>(request: IDBRequest<T>, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error(message));
  });
}

async function readAudioEntries(database: IDBDatabase): Promise<Array<{ word: string; audio: Blob }>> {
  return new Promise((resolve, reject) => {
    const entries: Array<{ word: string; audio: Blob }> = [];
    const request = database.transaction(DATABASE_STORES.insightAudio, 'readonly').objectStore(DATABASE_STORES.insightAudio).openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return resolve(entries);
      if (typeof cursor.key === 'string' && cursor.value instanceof Blob) entries.push({ word: cursor.key, audio: cursor.value });
      cursor.continue();
    };
    request.onerror = () => reject(request.error ?? new Error('No se pudieron leer los audios guardados.'));
  });
}

function audioFileName(word: string): string {
  return `audio/${encodeURIComponent(word)}.mp3`;
}

function legacyRecords(manifest: Pick<EnrichmentBackupManifest, 'insights' | 'events' | 'audio'>): WordRecord[] {
  const records = new Map<string, WordRecord>();
  const ensure = (word: string, at: string): WordRecord => {
    const current = records.get(word);
    if (current) return current;
    const insight = manifest.insights.find((item) => item.word === word);
    const created: WordRecord = { version: 2, word, pinyin: insight?.pinyin ?? '', meaning: '', firstSeenAt: at, lastSeenAt: at, tapCount: 0, longPressCount: 0, insightGenerationCount: 0, audioPlayCount: 0, interestScore: 0, favorite: false, tags: [], collectionStatus: 'active', partOfSpeech: insight?.linguistics?.partOfSpeech ?? [], semanticTags: insight?.linguistics?.semanticTags ?? [], relatedWords: insight?.linguistics?.relatedWords ?? [], classificationGeneratedAt: insight?.linguistics?.generation?.generatedAt, hasInsight: Boolean(insight), hasAudio: false, insightGeneratedAt: insight?.generation.generatedAt, sessionIds: [] };
    records.set(word, created);
    return created;
  };
  for (const insight of manifest.insights) ensure(insight.word, insight.generation.generatedAt);
  for (const event of [...manifest.events].sort((left, right) => left.occurredAt.localeCompare(right.occurredAt))) {
    const record = ensure(event.word, event.occurredAt);
    record.firstSeenAt = record.firstSeenAt < event.occurredAt ? record.firstSeenAt : event.occurredAt;
    record.lastSeenAt = record.lastSeenAt > event.occurredAt ? record.lastSeenAt : event.occurredAt;
    if (event.sessionId && !record.sessionIds.includes(event.sessionId)) record.sessionIds.push(event.sessionId);
    if (event.type === 'word_tapped') { record.tapCount += 1; record.interestScore += 1; record.lastTapAt = event.occurredAt; }
    if (event.type === 'word_card_opened') { record.longPressCount += 1; record.interestScore += 3; }
    if (event.type === 'lexical_generated') {
      record.lexicalStatus = 'provisional';
      record.lexicalProvider = event.provider;
      record.lexicalModel = event.model;
      record.lexicalGeneratedAt = event.occurredAt;
    }
    if (event.type === 'insight_generated') { record.insightGenerationCount += 1; record.interestScore += 4; record.hasInsight = true; record.insightGeneratedAt = event.occurredAt; }
    if (event.type === 'audio_generated') { record.hasAudio = true; record.audioGeneratedAt = event.occurredAt; }
    if (event.type === 'audio_played') { record.audioPlayCount += 1; record.interestScore += 2; record.lastAudioPlayedAt = event.occurredAt; }
    if (event.type === 'favorite_changed' && typeof event.favorite === 'boolean') record.favorite = event.favorite;
    if (event.type === 'organization_changed') {
      if (event.tags) record.tags = [...new Set(event.tags)];
      if (event.collectionStatus) { record.collectionStatus = event.collectionStatus; record.statusChangedAt = event.occurredAt; }
    }
    if ((event.type === 'classification_updated' || event.type === 'insight_generated') && event.linguistics) {
      record.partOfSpeech = event.linguistics.partOfSpeech;
      record.semanticTags = event.linguistics.semanticTags;
      record.relatedWords = event.linguistics.relatedWords;
      record.classificationGeneratedAt = event.linguistics.generation?.generatedAt ?? event.occurredAt;
    }
  }
  for (const item of manifest.audio) ensure(item.word, new Date(0).toISOString()).hasAudio = true;
  return [...records.values()];
}

function mergeRecord(current: WordRecord | undefined, incoming: WordRecord): WordRecord {
  if (!current) return incoming;
  const incomingStatusIsNewer = (incoming.statusChangedAt ?? '') > (current.statusChangedAt ?? '');
  const incomingClassificationWins = incoming.partOfSpeech.length > 0
    && (current.partOfSpeech.length === 0 || (incoming.classificationGeneratedAt ?? '') >= (current.classificationGeneratedAt ?? ''));
  return {
    ...incoming,
    pinyin: incoming.pinyin || current.pinyin,
    meaning: incoming.meaning || current.meaning,
    firstSeenAt: current.firstSeenAt < incoming.firstSeenAt ? current.firstSeenAt : incoming.firstSeenAt,
    lastSeenAt: current.lastSeenAt > incoming.lastSeenAt ? current.lastSeenAt : incoming.lastSeenAt,
    lastTapAt: [current.lastTapAt, incoming.lastTapAt].filter(Boolean).sort().at(-1),
    tapCount: Math.max(current.tapCount, incoming.tapCount),
    longPressCount: Math.max(current.longPressCount, incoming.longPressCount),
    insightGenerationCount: Math.max(current.insightGenerationCount, incoming.insightGenerationCount),
    audioPlayCount: Math.max(current.audioPlayCount, incoming.audioPlayCount),
    interestScore: Math.max(current.interestScore, incoming.interestScore),
    lexicalStatus: incoming.lexicalGeneratedAt && incoming.lexicalGeneratedAt >= (current.lexicalGeneratedAt ?? '') ? incoming.lexicalStatus : current.lexicalStatus,
    lexicalProvider: incoming.lexicalGeneratedAt && incoming.lexicalGeneratedAt >= (current.lexicalGeneratedAt ?? '') ? incoming.lexicalProvider : current.lexicalProvider,
    lexicalModel: incoming.lexicalGeneratedAt && incoming.lexicalGeneratedAt >= (current.lexicalGeneratedAt ?? '') ? incoming.lexicalModel : current.lexicalModel,
    lexicalGeneratedAt: [current.lexicalGeneratedAt, incoming.lexicalGeneratedAt].filter(Boolean).sort().at(-1),
    favorite: current.favorite || incoming.favorite,
    tags: [...new Set([...current.tags, ...incoming.tags])],
    collectionStatus: incomingStatusIsNewer ? incoming.collectionStatus : current.collectionStatus,
    statusChangedAt: [current.statusChangedAt, incoming.statusChangedAt].filter(Boolean).sort().at(-1),
    partOfSpeech: incomingClassificationWins ? incoming.partOfSpeech : current.partOfSpeech,
    semanticTags: incomingClassificationWins ? incoming.semanticTags : current.semanticTags,
    relatedWords: incomingClassificationWins ? incoming.relatedWords : current.relatedWords,
    classificationGeneratedAt: [current.classificationGeneratedAt, incoming.classificationGeneratedAt].filter(Boolean).sort().at(-1),
    hasInsight: current.hasInsight || incoming.hasInsight,
    hasAudio: current.hasAudio || incoming.hasAudio,
    sessionIds: [...new Set([...current.sessionIds, ...incoming.sessionIds])],
  };
}

function createZip(files: Record<string, Uint8Array>): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    zip(files, { level: 1 }, (error, archive) => error ? reject(error) : resolve(archive));
  });
}

function openZip(bytes: Uint8Array): Promise<Record<string, Uint8Array>> {
  return new Promise((resolve, reject) => {
    unzip(bytes, (error, files) => error ? reject(error) : resolve(files));
  });
}

function validListeningSession(input: unknown): boolean {
  if (!isRecord(input) || input.version !== 1 || !nonEmptyString(input.id) || !Array.isArray(input.words) || !Array.isArray(input.playedWords) || !isRecord(input.settings)) return false;
  if (!input.words.every((word) => Boolean(nonEmptyString(word))) || !input.playedWords.every((word) => Boolean(nonEmptyString(word)))) return false;
  return typeof input.currentIndex === 'number'
    && typeof input.currentTime === 'number'
    && Boolean(nonEmptyString(input.startedAt))
    && Boolean(nonEmptyString(input.updatedAt))
    && ['active', 'paused', 'completed', 'stopped', 'timer'].includes(String(input.status));
}

function validListeningExposureEvent(input: unknown): input is ListeningExposureEvent {
  if (!isRecord(input) || input.version !== 1 || !nonEmptyString(input.id) || !nonEmptyString(input.word) || !nonEmptyString(input.startedAt) || !nonEmptyString(input.endedAt)) return false;
  const rangesValid = input.coveredRanges === undefined || Array.isArray(input.coveredRanges)
    && input.coveredRanges.every((range) => Array.isArray(range) && range.length === 2 && range.every((item) => typeof item === 'number' && Number.isFinite(item)));
  return typeof input.listenedMs === 'number'
    && Number.isFinite(input.listenedMs)
    && typeof input.durationMs === 'number'
    && Number.isFinite(input.durationMs)
    && typeof input.completionRatio === 'number'
    && Number.isFinite(input.completionRatio)
    && input.completionRatio >= 0
    && input.completionRatio <= 1
    && rangesValid
    && ['completed', 'manual-skip', 'interruption', 'decode-error', 'session-stop'].includes(String(input.cause));
}

export function parseBackupManifest(input: unknown): EnrichmentBackupManifest {
  if (!isRecord(input) || input.app !== 'mo-reader-pwa' || ![1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, BACKUP_VERSION].includes(input.version as number)) throw new Error('El archivo no es un backup compatible de Mo Reader.');
  const version = Number(input.version);
  if (!Array.isArray(input.insights) || !Array.isArray(input.events) || !Array.isArray(input.audio)) throw new Error('El backup está incompleto.');

  const insights = input.insights.filter((item): item is WordInsight => {
    if (!isRecord(item) || item.version !== 2 || !nonEmptyString(item.word) || typeof item.pinyin !== 'string' || !nonEmptyString(item.explanationZh)) return false;
    if (!Array.isArray(item.examples) || item.examples.length !== 2 || !item.examples.every((example) => isRecord(example) && Boolean(nonEmptyString(example.zh)) && Boolean(nonEmptyString(example.pinyin)))) return false;
    return isRecord(item.usage) && typeof item.usage.memorize === 'boolean' && isRecord(item.generation) && item.generation.provider === 'openrouter' && Boolean(nonEmptyString(item.generation.model));
  });
  const events = input.events.filter((item): item is WordInteractionEvent => isRecord(item) && Boolean(nonEmptyString(item.id)) && EVENT_TYPES.has(nonEmptyString(item.type) ?? '') && Boolean(nonEmptyString(item.word)) && Boolean(nonEmptyString(item.occurredAt)));
  const audio = input.audio.filter((item): item is AudioBackupEntry => isRecord(item) && Boolean(nonEmptyString(item.word)) && Boolean(nonEmptyString(item.file)) && Boolean(nonEmptyString(item.mimeType)));
  if (insights.length !== input.insights.length || events.length !== input.events.length || audio.length !== input.audio.length) throw new Error('El backup contiene registros dañados o incompatibles.');

  const records = version >= 2 && Array.isArray(input.records)
    ? input.records.filter((item) => isRecord(item) && (item.version === 1 || item.version === 2) && Boolean(nonEmptyString(item.word)) && typeof item.favorite === 'boolean').map((item) => normalizeWordRecord(item as unknown as WordRecord))
    : [];
  if (version >= 2 && (!Array.isArray(input.records) || records.length !== input.records.length)) throw new Error('El backup contiene registros de palabras dañados.');
  if (version >= 2 && (!isRecord(input.readerState) || !isRecord(input.readerState.progress) || !isRecord(input.readerState.preferences))) throw new Error('El estado del lector dentro del backup está dañado.');
  const readerState = version >= 2
    ? input.readerState as unknown as ReaderStateBackup
    : null;
  if (version >= 2 && (!isRecord(input.aiSettings) || ![1, 2, 3].includes(Number(input.aiSettings.version)))) throw new Error('La configuración de IA dentro del backup está dañada.');
  const aiSettings = version >= 2 ? normalizeAiSettings(input.aiSettings) : null;
  let srs: EnrichmentBackupManifest['srs'] = null;
  if (version >= 4) {
    if (!isRecord(input.srs) || !Array.isArray(input.srs.cards) || !Array.isArray(input.srs.logs) || !isRecord(input.srs.settings)) throw new Error('Los datos de repaso dentro del backup están dañados.');
    const cards = input.srs.cards.filter((item): item is SrsCardRecord => isRecord(item) && item.version === 1 && Boolean(nonEmptyString(item.word)) && isRecord(item.card) && Boolean(nonEmptyString(item.card.due)) && Number.isFinite(Date.parse(String(item.card.due))) && typeof item.card.reps === 'number' && typeof item.card.state === 'number').map(normalizeSrsCard);
    const logs = input.srs.logs.filter((item): item is SrsReviewLogRecord => isRecord(item) && item.version === 1 && Boolean(nonEmptyString(item.id)) && Boolean(nonEmptyString(item.word)) && Boolean(nonEmptyString(item.reviewedAt)) && ['again', 'hard', 'good', 'easy'].includes(String(item.rating)));
    if (cards.length !== input.srs.cards.length || logs.length !== input.srs.logs.length) throw new Error('El historial de repaso contiene registros dañados.');
    srs = { cards, logs, settings: normalizeSrsSettings(input.srs.settings as unknown as Partial<SrsSettings>) };
  }

  let dictionary: StoredBackupDictionary | null = null;
  if (version >= 7) {
    if (!isRecord(input.dictionary) || input.dictionary.version !== 1 || !Array.isArray(input.dictionary.entries)) throw new Error('El diccionario dentro del backup está dañado.');
    const parsedDictionary = parseStoredBackupDictionary(input.dictionary);
    if (parsedDictionary.size !== input.dictionary.entries.length || parsedDictionary.size < 7_000) throw new Error('El backup no contiene el diccionario completo.');
    dictionary = { version: 1, entries: dictionaryToLexicalEntries(parsedDictionary) };
  }

  let listening: ListeningData | null = null;
  if (version >= 8) {
    if (!isRecord(input.listening) || ![1, 2, 3].includes(input.listening.version as number) || !Array.isArray(input.listening.history)) throw new Error('El historial de escucha dentro del backup está dañado.');
    const exposureEventsAreValid = input.listening.version === 1 || Array.isArray(input.listening.exposureEvents) && input.listening.exposureEvents.every(validListeningExposureEvent);
    const sessionPreviewIsValid = input.listening.version !== 3 || input.listening.sessionPreview === null || validListeningSession(input.listening.sessionPreview);
    if ((input.listening.current !== null && !validListeningSession(input.listening.current)) || !input.listening.history.every(validListeningSession) || !exposureEventsAreValid || !sessionPreviewIsValid) throw new Error('El historial de escucha dentro del backup está dañado.');
    listening = normalizeListeningData(input.listening);
  }

  const contextualExplanations = Array.isArray(input.contextualExplanations)
    ? input.contextualExplanations.filter(validContextualExplanation)
    : [];
  if (Array.isArray(input.contextualExplanations) && contextualExplanations.length !== input.contextualExplanations.length) throw new Error('El backup contiene explicaciones contextuales dañadas.');

  const contextualAudio = version >= 11 && Array.isArray(input.contextualAudio)
    ? input.contextualAudio.filter(validContextualAudio)
    : [];
  if (version >= 11 && (!Array.isArray(input.contextualAudio) || contextualAudio.length !== input.contextualAudio.length)) throw new Error('El backup contiene audios contextuales dañados.');

  const contextualActivity = version >= 12 && Array.isArray(input.contextualActivity)
    ? input.contextualActivity.filter(validContextualActivity).map((activity) => normalizeContextualActivity(activity, activity.explanationKey))
    : [];
  if (version >= 12 && (!Array.isArray(input.contextualActivity) || contextualActivity.length !== input.contextualActivity.length)) throw new Error('El backup contiene actividad contextual dañada.');

  return { app: 'mo-reader-pwa', version: BACKUP_VERSION, exportedAt: nonEmptyString(input.exportedAt) ?? new Date(0).toISOString(), insights, events, audio, records, readerState, aiSettings, srs, dictionary, listening, contextualExplanations, contextualAudio, contextualActivity };
}

export async function getEnrichmentBackupSummary(dictionaryWords = 0): Promise<EnrichmentBackupSummary> {
  const database = await openMoReaderDatabase();
  try {
    const transaction = database.transaction([DATABASE_STORES.wordRecords, DATABASE_STORES.wordInsights, DATABASE_STORES.insightAudio, DATABASE_STORES.contextualAudio, DATABASE_STORES.wordEvents, DATABASE_STORES.srsReviewLogs], 'readonly');
    const [records, insights, wordAudio, contextualAudio, events, reviews] = await Promise.all([
      requestResult(transaction.objectStore(DATABASE_STORES.wordRecords).count(), 'No se pudieron contar las palabras.'),
      requestResult(transaction.objectStore(DATABASE_STORES.wordInsights).count(), 'No se pudieron contar las explicaciones.'),
      requestResult(transaction.objectStore(DATABASE_STORES.insightAudio).count(), 'No se pudieron contar los audios.'),
      requestResult(transaction.objectStore(DATABASE_STORES.contextualAudio).count(), 'No se pudieron contar los audios contextuales.'),
      requestResult(transaction.objectStore(DATABASE_STORES.wordEvents).count(), 'No se pudieron contar los eventos.'),
      requestResult(transaction.objectStore(DATABASE_STORES.srsReviewLogs).count(), 'No se pudieron contar los repasos.'),
    ]);
    return { words: Math.max(records, insights), dictionaryWords, audio: wordAudio + contextualAudio, events, reviews };
  } finally {
    database.close();
  }
}

export async function createEnrichmentBackup(dictionary: DictionaryIndex): Promise<{ blob: Blob; summary: EnrichmentBackupSummary }> {
  const database = await openMoReaderDatabase();
  try {
    const readTransaction = database.transaction([DATABASE_STORES.wordInsights, DATABASE_STORES.wordEvents, DATABASE_STORES.wordRecords, DATABASE_STORES.srsCards, DATABASE_STORES.srsReviewLogs, DATABASE_STORES.contextualExplanations, DATABASE_STORES.contextualAudio, DATABASE_STORES.contextualActivity], 'readonly');
    const [insights, events, records, srsCards, srsLogs, audioEntries, contextualExplanations, contextualAudioRecords, contextualActivity] = await Promise.all([
      requestResult(readTransaction.objectStore(DATABASE_STORES.wordInsights).getAll(), 'No se pudieron leer las palabras guardadas.') as Promise<WordInsight[]>,
      requestResult(readTransaction.objectStore(DATABASE_STORES.wordEvents).getAll(), 'No se pudieron leer las estadísticas.') as Promise<WordInteractionEvent[]>,
      requestResult(readTransaction.objectStore(DATABASE_STORES.wordRecords).getAll(), 'No se pudo leer la colección de palabras.') as Promise<WordRecord[]>,
      requestResult(readTransaction.objectStore(DATABASE_STORES.srsCards).getAll(), 'No se pudieron leer las tarjetas de repaso.') as Promise<SrsCardRecord[]>,
      requestResult(readTransaction.objectStore(DATABASE_STORES.srsReviewLogs).getAll(), 'No se pudo leer el historial de repaso.') as Promise<SrsReviewLogRecord[]>,
      readAudioEntries(database),
      requestResult(readTransaction.objectStore(DATABASE_STORES.contextualExplanations).getAll(), 'No se pudieron leer las explicaciones contextuales.') as Promise<ContextualExplanation[]>,
      requestResult(readTransaction.objectStore(DATABASE_STORES.contextualAudio).getAll(), 'No se pudieron leer los audios contextuales.') as Promise<ContextualAudioRecord[]>,
      requestResult(readTransaction.objectStore(DATABASE_STORES.contextualActivity).getAll(), 'No se pudo leer la actividad contextual.') as Promise<ContextualExplanationActivity[]>,
    ]);
    const audio: AudioBackupEntry[] = audioEntries.map((entry) => ({ word: entry.word, file: audioFileName(entry.word), mimeType: entry.audio.type || 'audio/mpeg' }));
    const contextualAudio: ContextualAudioBackupEntry[] = contextualAudioRecords.map((record, index) => {
      const { audio: _audio, ...metadata } = record;
      return { ...metadata, file: `contextual-audio/${index}.mp3`, mimeType: record.audio.type || record.generation.mimeType || 'audio/mpeg' };
    });
    const dictionaryEntries: LexicalEntryV1[] = dictionaryToLexicalEntries(dictionary);
    if (dictionaryEntries.length < 7_000) throw new Error('El diccionario principal todavía no está completo; el backup no fue creado.');
    const exportedAt = new Date().toISOString();
    const manifest: EnrichmentBackupManifest = { app: 'mo-reader-pwa', version: BACKUP_VERSION, exportedAt, insights, events, audio, records: records.map(normalizeWordRecord), readerState: exportReaderState(), aiSettings: loadAiSettings(), srs: { cards: srsCards.map(normalizeSrsCard), logs: srsLogs, settings: loadSrsSettings() }, dictionary: { version: 1, entries: dictionaryEntries }, listening: exportListeningData(), contextualExplanations, contextualAudio, contextualActivity: contextualActivity.map((activity) => normalizeContextualActivity(activity, activity.explanationKey)) };
    const files: Record<string, Uint8Array> = { [MANIFEST_NAME]: strToU8(JSON.stringify(manifest, null, 2)) };
    for (const entry of audioEntries) files[audioFileName(entry.word)] = new Uint8Array(await entry.audio.arrayBuffer());
    for (let index = 0; index < contextualAudioRecords.length; index += 1) files[contextualAudio[index].file] = new Uint8Array(await contextualAudioRecords[index].audio.arrayBuffer());
    const archive = await createZip(files);
    markBackupComplete(exportedAt);
    return { blob: new Blob([new Uint8Array(archive).buffer], { type: 'application/zip' }), summary: { words: Math.max(records.length, insights.length), dictionaryWords: dictionaryEntries.length, audio: audio.length + contextualAudio.length, events: events.length, reviews: srsLogs.length } };
  } finally {
    database.close();
  }
}

export async function restoreEnrichmentBackup(file: File): Promise<EnrichmentBackupSummary> {
  let archive: Record<string, Uint8Array>;
  try { archive = await openZip(new Uint8Array(await file.arrayBuffer())); }
  catch { throw new Error('No se pudo abrir el ZIP del backup.'); }
  const manifestBytes = archive[MANIFEST_NAME];
  if (!manifestBytes) throw new Error(`El backup no contiene ${MANIFEST_NAME}.`);
  let raw: unknown;
  try { raw = JSON.parse(strFromU8(manifestBytes)) as unknown; }
  catch { throw new Error('El JSON principal del backup no es válido.'); }
  const manifest = parseBackupManifest(raw);
  for (const item of manifest.audio) if (!archive[item.file]) throw new Error(`Falta el audio de ${item.word} en el backup.`);
  for (const item of manifest.contextualAudio) if (!archive[item.file]) throw new Error('Falta un audio contextual en el backup.');
  const importedRecords = manifest.records.length ? manifest.records : legacyRecords(manifest);
  const database = await openMoReaderDatabase();
  try {
    const existingRecords = await requestResult(database.transaction(DATABASE_STORES.wordRecords, 'readonly').objectStore(DATABASE_STORES.wordRecords).getAll(), 'No se pudo preparar la fusión.') as WordRecord[];
    const existingSrsCards = await requestResult(database.transaction(DATABASE_STORES.srsCards, 'readonly').objectStore(DATABASE_STORES.srsCards).getAll(), 'No se pudo preparar el repaso.') as SrsCardRecord[];
    const existingContextualActivity = await requestResult(database.transaction(DATABASE_STORES.contextualActivity, 'readonly').objectStore(DATABASE_STORES.contextualActivity).getAll(), 'No se pudo preparar la actividad contextual.') as ContextualExplanationActivity[];
    const currentRecords = new Map(existingRecords.map(normalizeWordRecord).map((record) => [record.word, record]));
    const currentSrsCards = new Map(existingSrsCards.map(normalizeSrsCard).map((card) => [card.word, card]));
    const currentContextualActivity = new Map(existingContextualActivity.map((activity) => [activity.explanationKey, normalizeContextualActivity(activity, activity.explanationKey)]));
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction([DATABASE_STORES.wordInsights, DATABASE_STORES.wordEvents, DATABASE_STORES.insightAudio, DATABASE_STORES.wordRecords, DATABASE_STORES.srsCards, DATABASE_STORES.srsReviewLogs, DATABASE_STORES.appMeta, DATABASE_STORES.contextualExplanations, DATABASE_STORES.contextualAudio, DATABASE_STORES.contextualActivity], 'readwrite');
      const insightStore = transaction.objectStore(DATABASE_STORES.wordInsights);
      const eventStore = transaction.objectStore(DATABASE_STORES.wordEvents);
      const audioStore = transaction.objectStore(DATABASE_STORES.insightAudio);
      const recordStore = transaction.objectStore(DATABASE_STORES.wordRecords);
      const srsCardStore = transaction.objectStore(DATABASE_STORES.srsCards);
      const srsLogStore = transaction.objectStore(DATABASE_STORES.srsReviewLogs);
      const contextualExplanationStore = transaction.objectStore(DATABASE_STORES.contextualExplanations);
      const contextualAudioStore = transaction.objectStore(DATABASE_STORES.contextualAudio);
      const contextualActivityStore = transaction.objectStore(DATABASE_STORES.contextualActivity);
      if (manifest.dictionary) transaction.objectStore(DATABASE_STORES.appMeta).put(manifest.dictionary, BACKUP_DICTIONARY_KEY);
      for (const insight of manifest.insights) insightStore.put(insight, insight.word.trim());
      for (const explanation of manifest.contextualExplanations) contextualExplanationStore.put(explanation, `${explanation.fragment.trim()}\u0000${explanation.targetWord?.trim() ?? ''}`);
      for (const item of manifest.contextualAudio) {
        const { file: _file, mimeType, ...metadata } = item;
        contextualAudioStore.put({ ...metadata, audio: new Blob([new Uint8Array(archive[item.file]).buffer], { type: mimeType }) } satisfies ContextualAudioRecord, item.explanationKey);
      }
      for (const incoming of manifest.contextualActivity) {
        const current = currentContextualActivity.get(incoming.explanationKey);
        const merged = normalizeContextualActivity({
          ...incoming,
          viewCount: Math.max(current?.viewCount ?? 0, incoming.viewCount),
          audioPlayCount: Math.max(current?.audioPlayCount ?? 0, incoming.audioPlayCount),
          lastViewedAt: [current?.lastViewedAt, incoming.lastViewedAt].filter((value): value is string => Boolean(value)).sort().at(-1) ?? null,
          lastPlayedAt: [current?.lastPlayedAt, incoming.lastPlayedAt].filter((value): value is string => Boolean(value)).sort().at(-1) ?? null,
        }, incoming.explanationKey);
        contextualActivityStore.put(merged, incoming.explanationKey);
      }
      for (const event of manifest.events) eventStore.put(event, event.id);
      for (const record of importedRecords) {
        const merged = mergeRecord(currentRecords.get(record.word), record);
        recordStore.put(merged, merged.word.trim());
      }
      for (const item of manifest.audio) {
        const bytes = archive[item.file];
        audioStore.put(new Blob([new Uint8Array(bytes).buffer], { type: item.mimeType }), item.word.trim());
      }
      for (const card of manifest.srs?.cards ?? []) {
        const current = currentSrsCards.get(card.word);
        const currentDate = current?.card.lastReview ?? current?.suspendedAt ?? current?.enrolledAt ?? '';
        const incomingDate = card.card.lastReview ?? card.suspendedAt ?? card.enrolledAt;
        srsCardStore.put(!current || incomingDate >= currentDate ? card : current, card.word);
      }
      for (const log of manifest.srs?.logs ?? []) srsLogStore.put(log, log.id);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('No se pudo restaurar el backup.'));
      transaction.onabort = () => reject(transaction.error ?? new Error('La restauración fue cancelada.'));
    });
    if (manifest.readerState) restoreReaderState(manifest.readerState);
    if (manifest.aiSettings) saveAiSettings(manifest.aiSettings);
    if (manifest.srs) saveSrsSettings(manifest.srs.settings);
    if (manifest.listening) restoreListeningData(manifest.listening);
    markBackupComplete();
    return { words: importedRecords.length, dictionaryWords: manifest.dictionary?.entries.length ?? 0, audio: manifest.audio.length + manifest.contextualAudio.length, events: manifest.events.length, reviews: manifest.srs?.logs.length ?? 0 };
  } finally {
    database.close();
  }
}
