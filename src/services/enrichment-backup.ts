import { strFromU8, strToU8 } from 'fflate';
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
import { COLLOCATION_CATEGORIES, normalizeCollocationActivity, type CollocationActivity, type CollocationAudioRecord, type CollocationSet } from '../domain/collocation';
import { validateTutorExplanation, type TutorAudioRecord, type TutorExplanationRecord } from '../domain/tutor';
import { isReferenceAudioMetadata, isReferenceAudioRecord, referenceAudioFileName, type ReferenceAudioRecord } from '../domain/reference-audio';
import { isSentenceReference, mergeSentenceReferences, type SentenceReference } from '../domain/word-references';
import { sha256Hex } from './reference-audio-generation';
import type { StoredSessionTranslation } from './session-translations-storage';
import { blobChunks, buildZipArchive, byteChunks, createPersistentSink, importZipAudio, readZipEntry, type ArchiveSource } from './backup-archive';
import { normalizeInteractThread, type InteractThread } from '../domain/interact';
import { loadAllInteractThreads, saveInteractThread, type InteractReasonLogEntry } from './interact-storage';

const BACKUP_VERSION = 17;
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

interface CollocationAudioBackupEntry extends Omit<CollocationAudioRecord, 'audio'> {
  file: string;
}

interface ReferenceAudioBackupEntry extends Omit<ReferenceAudioRecord, 'audio'> {
  file: string;
}

export interface TutorAudioBackupEntry {
  version: 1;
  key: string;
  file: string;
  mimeType: string;
  durationSeconds: number;
  source: 'elevenlabs' | 'azure-speech' | 'external';
  voice?: string;
  signature?: string;
  generatedAt: string;
}

interface EnrichmentBackupManifest {
  app: 'mo-reader-pwa';
  version: 17;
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
  collocations: CollocationSet[];
  collocationAudio: CollocationAudioBackupEntry[];
  collocationActivity: CollocationActivity[];
  tutorExplanations: TutorExplanationRecord[];
  tutorAudio: TutorAudioBackupEntry[];
  sessionTranslations: StoredSessionTranslation[];
  sentences: SentenceReference[];
  referenceAudio: ReferenceAudioBackupEntry[];
  interactThreads: InteractThread[];
  interactReasonLog: InteractReasonLogEntry[];
}

export interface EnrichmentBackupSummary {
  words: number;
  dictionaryWords: number;
  audio: number;
  events: number;
  reviews: number;
  collocations: number;
  collocationAudio: number;
  tutorExplanations: number;
  tutorAudio: number;
  sentences: number;
  referenceAudio: number;
  conversations: number;
  turns: number;
  tokens: number;
  costUsd: number;
  estimatedCost: boolean;
}

function threadUsageSummary(threads: readonly InteractThread[]): { conversations: number; turns: number; tokens: number; costUsd: number; estimatedCost: boolean } {
  let turns = 0;
  let tokens = 0;
  let costUsd = 0;
  let estimatedCost = false;
  for (const thread of threads) {
    turns += thread.turns.length;
    for (const turn of thread.turns) {
      for (const usage of [turn.generation?.correctionUsage, turn.generation?.replyUsage]) {
        if (!usage) continue;
        tokens += usage.totalTokens ?? (usage.promptTokens ?? 0) + (usage.completionTokens ?? 0);
        costUsd += usage.costUsd ?? 0;
        estimatedCost ||= usage.estimated === true;
      }
    }
  }
  return { conversations: threads.length, turns, tokens, costUsd, estimatedCost };
}

export interface EnrichmentBackupResult {
  blob: Blob;
  summary: EnrichmentBackupSummary;
  /** Libera el archivo temporal (OPFS) después de iniciar la descarga. */
  cleanup(): Promise<void>;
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

function validCollocationSet(input: unknown): input is CollocationSet {
  if (!isRecord(input) || input.version !== 1 || !nonEmptyString(input.word) || !Array.isArray(input.items)) return false;
  return input.items.every((item) => isRecord(item)
    && Boolean(nonEmptyString(item.id))
    && Boolean(nonEmptyString(item.text))
    && typeof item.pinyin === 'string'
    && typeof item.translation === 'string'
    && (COLLOCATION_CATEGORIES as readonly string[]).includes(String(item.category)));
}

function validCollocationAudio(input: unknown): input is CollocationAudioBackupEntry {
  if (!isRecord(input) || input.version !== 1 || !nonEmptyString(input.key) || !nonEmptyString(input.word) || !nonEmptyString(input.text) || !nonEmptyString(input.signature) || !nonEmptyString(input.file) || !isRecord(input.generation)) return false;
  const generation = input.generation;
  return generation.provider === 'azure-speech'
    && generation.model === 'azure-neural'
    && Boolean(nonEmptyString(generation.voice))
    && typeof generation.characterCount === 'number'
    && Boolean(nonEmptyString(generation.generatedAt));
}

function validCollocationActivity(input: unknown): input is CollocationActivity {
  if (!isRecord(input) || input.version !== 1 || !nonEmptyString(input.key)) return false;
  return Number.isInteger(input.playCount) && Number(input.playCount) >= 0 && (input.lastPlayedAt === null || Boolean(nonEmptyString(input.lastPlayedAt)));
}

function validTutorAudio(input: unknown): input is TutorAudioBackupEntry {
  if (!isRecord(input) || input.version !== 1) return false;
  if (!nonEmptyString(input.key) || !nonEmptyString(input.file) || !nonEmptyString(input.mimeType)) return false;
  if (typeof input.durationSeconds !== 'number' || input.durationSeconds <= 0) return false;
  return ['elevenlabs', 'azure-speech', 'external'].includes(String(input.source));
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

function collocationAudioFileName(key: string): string {
  return `collocation-audio/${encodeURIComponent(key)}.mp3`;
}

function tutorAudioFileName(key: string): string {
  return `tutor-audio/${encodeURIComponent(key)}.mp3`;
}

/**
 * Verifica los TTS en paralelo acotado. El SHA-256 de cada clip es barato,
 * pero hacerlo de uno en uno con cientos de frases suma segundos al backup.
 */
async function verifyReferenceAudioRecords(records: readonly ReferenceAudioRecord[]): Promise<ReferenceAudioRecord[]> {
  const valid: ReferenceAudioRecord[] = [];
  const concurrency = 4;
  for (let index = 0; index < records.length; index += concurrency) {
    const chunk = records.slice(index, index + concurrency);
    const results = await Promise.all(chunk.map(async (record) => {
      if (!isReferenceAudioRecord(record)) return null;
      if (record.audio.size !== record.bytes) return null;
      try {
        return await sha256Hex(record.audio) === record.sha256 ? record : null;
      } catch {
        return null;
      }
    }));
    for (const record of results) if (record) valid.push(record);
  }
  return valid;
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
  if (!isRecord(input) || input.app !== 'mo-reader-pwa' || ![1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, BACKUP_VERSION].includes(input.version as number)) throw new Error('El archivo no es un backup compatible de Mo Reader.');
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

  const collocations = version >= 13 && Array.isArray(input.collocations)
    ? input.collocations.filter(validCollocationSet)
    : [];
  if (version >= 13 && (!Array.isArray(input.collocations) || collocations.length !== input.collocations.length)) throw new Error('El backup contiene combinaciones dañadas.');

  const collocationAudio = version >= 13 && Array.isArray(input.collocationAudio)
    ? input.collocationAudio.filter(validCollocationAudio)
    : [];
  if (version >= 13 && (!Array.isArray(input.collocationAudio) || collocationAudio.length !== input.collocationAudio.length)) throw new Error('El backup contiene audios de combinaciones dañados.');

  const collocationActivity = version >= 13 && Array.isArray(input.collocationActivity)
    ? input.collocationActivity.filter(validCollocationActivity).map((activity) => normalizeCollocationActivity(activity, activity.key))
    : [];
  if (version >= 13 && (!Array.isArray(input.collocationActivity) || collocationActivity.length !== input.collocationActivity.length)) throw new Error('El backup contiene actividad de combinaciones dañada.');

  const tutorExplanations = version >= 14 && Array.isArray(input.tutorExplanations)
    ? input.tutorExplanations.filter(validateTutorExplanation)
    : [];
  if (version >= 14 && Array.isArray(input.tutorExplanations) && tutorExplanations.length !== input.tutorExplanations.length) {
    throw new Error('El backup contiene explicaciones del tutor dañadas.');
  }

  const tutorAudio = version >= 14 && Array.isArray(input.tutorAudio)
    ? input.tutorAudio.filter(validTutorAudio)
    : [];
  if (version >= 14 && Array.isArray(input.tutorAudio) && tutorAudio.length !== input.tutorAudio.length) {
    throw new Error('El backup contiene audios del tutor dañados.');
  }

  const sessionTranslations = version >= 15 && Array.isArray(input.sessionTranslations)
    ? input.sessionTranslations.filter((item): item is StoredSessionTranslation => isRecord(item) && item.version === 1 && Boolean(nonEmptyString(item.sessionId)) && isRecord(item.result) && Array.isArray((item.result as { segments?: unknown }).segments))
    : [];
  if (version >= 15 && (!Array.isArray(input.sessionTranslations) || sessionTranslations.length !== input.sessionTranslations.length)) {
    throw new Error('El backup contiene traducciones locales dañadas.');
  }

  const sentences = version >= 16 && Array.isArray(input.sentences)
    ? input.sentences.filter(isSentenceReference)
    : [];
  if (version >= 16 && (!Array.isArray(input.sentences) || sentences.length !== input.sentences.length)) {
    throw new Error('El backup contiene oraciones dañadas.');
  }

  const referenceAudio = version >= 16 && Array.isArray(input.referenceAudio)
    ? input.referenceAudio.filter((item): item is ReferenceAudioBackupEntry =>
      isRecord(item)
      && Boolean(nonEmptyString(item.file))
      && isReferenceAudioMetadata(item))
    : [];
  if (version >= 16 && (!Array.isArray(input.referenceAudio) || referenceAudio.length !== input.referenceAudio.length)) {
    throw new Error('El backup contiene audios TTS dañados.');
  }

  const interactThreads = version >= 17 && Array.isArray(input.interactThreads)
    ? input.interactThreads.map(normalizeInteractThread).filter((thread): thread is InteractThread => thread !== null)
    : [];
  if (version >= 17 && (!Array.isArray(input.interactThreads) || interactThreads.length !== input.interactThreads.length)) {
    throw new Error('El backup contiene conversaciones dañadas.');
  }

  const interactReasonLog = version >= 17 && Array.isArray(input.interactReasonLog)
    ? input.interactReasonLog.filter((item): item is InteractReasonLogEntry =>
      isRecord(item)
      && typeof item.threadId === 'string'
      && typeof item.turnId === 'string'
      && typeof item.kind === 'string'
      && typeof item.title === 'string'
      && Boolean(nonEmptyString(item.createdAt)))
    : [];
  if (version >= 17 && (!Array.isArray(input.interactReasonLog) || interactReasonLog.length !== input.interactReasonLog.length)) {
    throw new Error('El backup contiene patrones de corrección dañados.');
  }

  return { app: 'mo-reader-pwa', version: BACKUP_VERSION, exportedAt: nonEmptyString(input.exportedAt) ?? new Date(0).toISOString(), insights, events, audio, records, readerState, aiSettings, srs, dictionary, listening, contextualExplanations, contextualAudio, contextualActivity, collocations, collocationAudio, collocationActivity, tutorExplanations, tutorAudio, sessionTranslations, sentences, referenceAudio, interactThreads, interactReasonLog };
}

export async function getEnrichmentBackupSummary(dictionaryWords = 0): Promise<EnrichmentBackupSummary> {
  const database = await openMoReaderDatabase();
  try {
    const transaction = database.transaction([DATABASE_STORES.wordRecords, DATABASE_STORES.wordInsights, DATABASE_STORES.insightAudio, DATABASE_STORES.contextualAudio, DATABASE_STORES.wordEvents, DATABASE_STORES.srsReviewLogs, DATABASE_STORES.collocations, DATABASE_STORES.collocationAudio, DATABASE_STORES.tutorExplanations, DATABASE_STORES.tutorAudio, DATABASE_STORES.wordReferences, DATABASE_STORES.referenceAudio, DATABASE_STORES.interactThreads], 'readonly');
    const [records, insights, wordAudio, contextualAudio, events, reviews, collocations, collocationAudio, tutorExplanations, tutorAudio, sentences, referenceAudio, interactThreads] = await Promise.all([
      requestResult(transaction.objectStore(DATABASE_STORES.wordRecords).count(), 'No se pudieron contar las palabras.'),
      requestResult(transaction.objectStore(DATABASE_STORES.wordInsights).count(), 'No se pudieron contar las explicaciones.'),
      requestResult(transaction.objectStore(DATABASE_STORES.insightAudio).count(), 'No se pudieron contar los audios.'),
      requestResult(transaction.objectStore(DATABASE_STORES.contextualAudio).count(), 'No se pudieron contar los audios contextuales.'),
      requestResult(transaction.objectStore(DATABASE_STORES.wordEvents).count(), 'No se pudieron contar los eventos.'),
      requestResult(transaction.objectStore(DATABASE_STORES.srsReviewLogs).count(), 'No se pudieron contar los repasos.'),
      requestResult(transaction.objectStore(DATABASE_STORES.collocations).count(), 'No se pudieron contar las combinaciones.'),
      requestResult(transaction.objectStore(DATABASE_STORES.collocationAudio).count(), 'No se pudieron contar los audios de combinaciones.'),
      requestResult(transaction.objectStore(DATABASE_STORES.tutorExplanations).count(), 'No se pudieron contar las explicaciones del tutor.'),
      requestResult(transaction.objectStore(DATABASE_STORES.tutorAudio).count(), 'No se pudieron contar los audios del tutor.'),
      requestResult(transaction.objectStore(DATABASE_STORES.wordReferences).count(), 'No se pudieron contar las oraciones.'),
      requestResult(transaction.objectStore(DATABASE_STORES.referenceAudio).count(), 'No se pudieron contar los audios TTS.'),
      requestResult(transaction.objectStore(DATABASE_STORES.interactThreads).getAll(), 'No se pudieron contar las conversaciones.'),
    ]);
    const threads = (interactThreads as Array<{ turnCount?: number; tokens?: number; costUsd?: number; estimatedCost?: boolean }>);
    const tokens = threads.reduce((total, thread) => total + (typeof thread.tokens === 'number' ? thread.tokens : 0), 0);
    const costUsd = threads.reduce((total, thread) => total + (typeof thread.costUsd === 'number' ? thread.costUsd : 0), 0);
    const turns = threads.reduce((total, thread) => total + (typeof thread.turnCount === 'number' ? thread.turnCount : 0), 0);
    return { words: Math.max(records, insights), dictionaryWords, audio: wordAudio + contextualAudio + collocationAudio + tutorAudio + referenceAudio, events, reviews, collocations, collocationAudio, tutorExplanations, tutorAudio, sentences, referenceAudio, conversations: threads.length, turns, tokens, costUsd, estimatedCost: threads.some((thread) => thread.estimatedCost === true) };
  } finally {
    database.close();
  }
}

export async function createEnrichmentBackup(dictionary: DictionaryIndex, onProgress?: (done: number, total: number) => void): Promise<EnrichmentBackupResult> {
  const database = await openMoReaderDatabase();
  try {
    const readTransaction = database.transaction([
      DATABASE_STORES.wordInsights,
      DATABASE_STORES.wordEvents,
      DATABASE_STORES.wordRecords,
      DATABASE_STORES.srsCards,
      DATABASE_STORES.srsReviewLogs,
      DATABASE_STORES.contextualExplanations,
      DATABASE_STORES.contextualAudio,
      DATABASE_STORES.contextualActivity,
      DATABASE_STORES.collocations,
      DATABASE_STORES.collocationAudio,
      DATABASE_STORES.collocationActivity,
      DATABASE_STORES.tutorExplanations,
      DATABASE_STORES.tutorAudio,
      DATABASE_STORES.sessionTranslations,
      DATABASE_STORES.wordReferences,
      DATABASE_STORES.referenceAudio,
      DATABASE_STORES.interactErrorLog,
    ], 'readonly');
    const [insights, events, records, srsCards, srsLogs, audioEntries, contextualExplanations, contextualAudioRecords, contextualActivity, collocationSets, collocationAudioRecords, collocationActivity, tutorExplanations, tutorAudioRecords, sessionTranslations, wordReferences, referenceAudioRecords, interactReasonLog] = await Promise.all([
      requestResult(readTransaction.objectStore(DATABASE_STORES.wordInsights).getAll(), 'No se pudieron leer las palabras guardadas.') as Promise<WordInsight[]>,
      requestResult(readTransaction.objectStore(DATABASE_STORES.wordEvents).getAll(), 'No se pudieron leer las estadísticas.') as Promise<WordInteractionEvent[]>,
      requestResult(readTransaction.objectStore(DATABASE_STORES.wordRecords).getAll(), 'No se pudo leer la colección de palabras.') as Promise<WordRecord[]>,
      requestResult(readTransaction.objectStore(DATABASE_STORES.srsCards).getAll(), 'No se pudieron leer las tarjetas de repaso.') as Promise<SrsCardRecord[]>,
      requestResult(readTransaction.objectStore(DATABASE_STORES.srsReviewLogs).getAll(), 'No se pudo leer el historial de repaso.') as Promise<SrsReviewLogRecord[]>,
      readAudioEntries(database),
      requestResult(readTransaction.objectStore(DATABASE_STORES.contextualExplanations).getAll(), 'No se pudieron leer las explicaciones contextuales.') as Promise<ContextualExplanation[]>,
      requestResult(readTransaction.objectStore(DATABASE_STORES.contextualAudio).getAll(), 'No se pudieron leer los audios contextuales.') as Promise<ContextualAudioRecord[]>,
      requestResult(readTransaction.objectStore(DATABASE_STORES.contextualActivity).getAll(), 'No se pudo leer la actividad contextual.') as Promise<ContextualExplanationActivity[]>,
      requestResult(readTransaction.objectStore(DATABASE_STORES.collocations).getAll(), 'No se pudieron leer las combinaciones.') as Promise<CollocationSet[]>,
      requestResult(readTransaction.objectStore(DATABASE_STORES.collocationAudio).getAll(), 'No se pudieron leer los audios de combinaciones.') as Promise<CollocationAudioRecord[]>,
      requestResult(readTransaction.objectStore(DATABASE_STORES.collocationActivity).getAll(), 'No se pudo leer la actividad de combinaciones.') as Promise<CollocationActivity[]>,
      requestResult(readTransaction.objectStore(DATABASE_STORES.tutorExplanations).getAll(), 'No se pudieron leer las explicaciones del tutor.') as Promise<TutorExplanationRecord[]>,
      requestResult(readTransaction.objectStore(DATABASE_STORES.tutorAudio).getAll(), 'No se pudieron leer los audios del tutor.') as Promise<TutorAudioRecord[]>,
      requestResult(readTransaction.objectStore(DATABASE_STORES.sessionTranslations).getAll(), 'No se pudieron leer las traducciones locales.') as Promise<StoredSessionTranslation[]>,
      requestResult(readTransaction.objectStore(DATABASE_STORES.wordReferences).getAll(), 'No se pudieron leer las oraciones guardadas.') as Promise<SentenceReference[]>,
      requestResult(readTransaction.objectStore(DATABASE_STORES.referenceAudio).getAll(), 'No se pudieron leer los audios TTS.') as Promise<ReferenceAudioRecord[]>,
      requestResult(readTransaction.objectStore(DATABASE_STORES.interactErrorLog).getAll(), 'No se pudieron leer los patrones de corrección.') as Promise<InteractReasonLogEntry[]>,
    ]);
    const interactThreads = await loadAllInteractThreads();
    const audio: AudioBackupEntry[] = audioEntries.map((entry) => ({ word: entry.word, file: audioFileName(entry.word), mimeType: entry.audio.type || 'audio/mpeg' }));
    const contextualAudio: ContextualAudioBackupEntry[] = contextualAudioRecords.map((record, index) => {
      const { audio: _audio, ...metadata } = record;
      return { ...metadata, file: `contextual-audio/${index}.mp3`, mimeType: record.audio.type || record.generation.mimeType || 'audio/mpeg' };
    });
    const validCollocationSets = collocationSets.filter((set) => set?.version === 1 && Array.isArray(set.items));
    const validCollocationAudio = collocationAudioRecords.filter((record) => record?.version === 1 && record.audio instanceof Blob && Boolean(record.key));
    const collocationAudioBackup: CollocationAudioBackupEntry[] = validCollocationAudio.map((record) => {
      const { audio: _audio, ...metadata } = record;
      return { ...metadata, file: collocationAudioFileName(record.key) };
    });
    const validTutorExplanations = tutorExplanations.filter(validateTutorExplanation);
    const validTutorAudio = tutorAudioRecords.filter((record) => record?.version === 1 && record.audio instanceof Blob && Boolean(record.key));
    const tutorAudioBackup: TutorAudioBackupEntry[] = validTutorAudio.map((record) => {
      const { audio: _audio, ...metadata } = record;
      return { ...metadata, file: tutorAudioFileName(record.key) };
    });
    const validSentences = wordReferences.filter(isSentenceReference);
    const validReferenceAudio = await verifyReferenceAudioRecords(referenceAudioRecords);
    const referenceAudioBackup: ReferenceAudioBackupEntry[] = validReferenceAudio.map((record) => {
      const { audio: _audio, ...metadata } = record;
      return { ...metadata, file: referenceAudioFileName(record.key) };
    });
    const dictionaryEntries: LexicalEntryV1[] = dictionaryToLexicalEntries(dictionary);
    if (dictionaryEntries.length < 7_000) throw new Error('El diccionario principal todavía no está completo; el backup no fue creado.');
    const exportedAt = new Date().toISOString();
    const manifest: EnrichmentBackupManifest = { app: 'mo-reader-pwa', version: BACKUP_VERSION, exportedAt, insights, events, audio, records: records.map(normalizeWordRecord), readerState: exportReaderState(), aiSettings: loadAiSettings(), srs: { cards: srsCards.map(normalizeSrsCard), logs: srsLogs, settings: loadSrsSettings() }, dictionary: { version: 1, entries: dictionaryEntries }, listening: exportListeningData(), contextualExplanations, contextualAudio, contextualActivity: contextualActivity.map((activity) => normalizeContextualActivity(activity, activity.explanationKey)), collocations: validCollocationSets, collocationAudio: collocationAudioBackup, collocationActivity: collocationActivity.flatMap((activity) => typeof activity?.key === 'string' ? [normalizeCollocationActivity(activity, activity.key)] : []), tutorExplanations: validTutorExplanations, tutorAudio: tutorAudioBackup, sessionTranslations: (sessionTranslations as StoredSessionTranslation[]).filter((item) => item?.version === 1 && typeof item.sessionId === 'string' && Array.isArray(item.result?.segments)), sentences: validSentences, referenceAudio: referenceAudioBackup, interactThreads, interactReasonLog };

    // El manifiesto se serializa una sola vez (sin indentación para reducir
    // pico de memoria y tamaño). Los audios se leen de IndexedDB y se vuelcan
    // al ZIP de uno en uno, por lo que la RAM queda acotada al archivo mayor.
    const manifestBytes = strToU8(JSON.stringify(manifest));
    const referencesBytes = strToU8(JSON.stringify({ version: 1, exportedAt, sentences: validSentences }));
    const sources: ArchiveSource[] = [
      { name: MANIFEST_NAME, parts: () => byteChunks(manifestBytes) },
      { name: 'word-references.json', parts: () => byteChunks(referencesBytes) },
      ...audioEntries.map((entry): ArchiveSource => ({ name: audioFileName(entry.word), stored: true, parts: () => blobChunks(entry.audio) })),
      ...contextualAudioRecords.map((record, index): ArchiveSource => ({ name: contextualAudio[index].file, stored: true, parts: () => blobChunks(record.audio) })),
      ...validCollocationAudio.map((record): ArchiveSource => ({ name: collocationAudioFileName(record.key), stored: true, parts: () => blobChunks(record.audio) })),
      ...validTutorAudio.map((record): ArchiveSource => ({ name: tutorAudioFileName(record.key), stored: true, parts: () => blobChunks(record.audio) })),
      ...validReferenceAudio.map((record): ArchiveSource => ({ name: referenceAudioFileName(record.key), stored: true, parts: () => blobChunks(record.audio) })),
    ];
    const sink = await createPersistentSink('application/zip');
    const archive = await buildZipArchive(sources, sink, onProgress ? (progress) => onProgress(progress.done, progress.total) : undefined);
    markBackupComplete(exportedAt);
    return { blob: archive.blob, cleanup: archive.cleanup, summary: { words: Math.max(records.length, insights.length), dictionaryWords: dictionaryEntries.length, audio: audio.length + contextualAudio.length + collocationAudioBackup.length + tutorAudioBackup.length + referenceAudioBackup.length, events: events.length, reviews: srsLogs.length, collocations: validCollocationSets.length, collocationAudio: collocationAudioBackup.length, tutorExplanations: validTutorExplanations.length, tutorAudio: tutorAudioBackup.length, sentences: validSentences.length, referenceAudio: referenceAudioBackup.length, ...threadUsageSummary(interactThreads) } };
  } finally {
    database.close();
  }
}

export async function restoreEnrichmentBackup(file: File, onProgress?: (done: number, total: number) => void): Promise<EnrichmentBackupSummary> {
  let raw: unknown;
  let names: Set<string>;
  try {
    const scanned = await readZipEntry(file, MANIFEST_NAME);
    names = scanned.names;
    raw = JSON.parse(strFromU8(scanned.data)) as unknown;
  } catch (reason) {
    if (reason instanceof SyntaxError) throw new Error('El JSON principal del backup no es válido.');
    throw reason instanceof Error ? reason : new Error('No se pudo abrir el ZIP del backup.');
  }
  const manifest = parseBackupManifest(raw);
  for (const item of manifest.audio) if (!names.has(item.file)) throw new Error(`Falta el audio de ${item.word} en el backup.`);
  for (const item of manifest.contextualAudio) if (!names.has(item.file)) throw new Error('Falta un audio contextual en el backup.');
  for (const item of manifest.collocationAudio) if (!names.has(item.file)) throw new Error('Falta un audio de combinación en el backup.');
  for (const item of manifest.tutorAudio) if (!names.has(item.file)) throw new Error('Falta un audio del tutor en el backup.');
  for (const item of manifest.referenceAudio) if (!names.has(item.file)) throw new Error('Falta un audio TTS en el backup.');
  const importedRecords = manifest.records.length ? manifest.records : legacyRecords(manifest);
  const database = await openMoReaderDatabase();
  try {
    const existingRecords = await requestResult(database.transaction(DATABASE_STORES.wordRecords, 'readonly').objectStore(DATABASE_STORES.wordRecords).getAll(), 'No se pudo preparar la fusión.') as WordRecord[];
    const existingSrsCards = await requestResult(database.transaction(DATABASE_STORES.srsCards, 'readonly').objectStore(DATABASE_STORES.srsCards).getAll(), 'No se pudo preparar el repaso.') as SrsCardRecord[];
    const existingContextualActivity = await requestResult(database.transaction(DATABASE_STORES.contextualActivity, 'readonly').objectStore(DATABASE_STORES.contextualActivity).getAll(), 'No se pudo preparar la actividad contextual.') as ContextualExplanationActivity[];
    const currentRecords = new Map(existingRecords.map(normalizeWordRecord).map((record) => [record.word, record]));
    const currentSrsCards = new Map(existingSrsCards.map(normalizeSrsCard).map((card) => [card.word, card]));
    const currentContextualActivity = new Map(existingContextualActivity.map((activity) => [activity.explanationKey, normalizeContextualActivity(activity, activity.explanationKey)]));
    // Lecturas para la fusión "lo más reciente gana": restaurar un backup
    // antiguo nunca debe pisar contenido más nuevo que ya está en el dispositivo.
    const existingInsights = await requestResult(database.transaction(DATABASE_STORES.wordInsights, 'readonly').objectStore(DATABASE_STORES.wordInsights).getAll(), 'No se pudieron preparar las fichas.') as WordInsight[];
    const existingExplanations = await requestResult(database.transaction(DATABASE_STORES.contextualExplanations, 'readonly').objectStore(DATABASE_STORES.contextualExplanations).getAll(), 'No se pudieron preparar las explicaciones.') as ContextualExplanation[];
    const existingTutor = await requestResult(database.transaction(DATABASE_STORES.tutorExplanations, 'readonly').objectStore(DATABASE_STORES.tutorExplanations).getAll(), 'No se pudieron preparar las explicaciones del tutor.') as TutorExplanationRecord[];
    const existingReferences = await requestResult(database.transaction(DATABASE_STORES.wordReferences, 'readonly').objectStore(DATABASE_STORES.wordReferences).getAll(), 'No se pudieron preparar las oraciones.') as SentenceReference[];
    const existingThreads = await requestResult(database.transaction(DATABASE_STORES.interactThreads, 'readonly').objectStore(DATABASE_STORES.interactThreads).getAll(), 'No se pudieron preparar las conversaciones.') as InteractThread[];
    const currentThreads = new Map(existingThreads.map((thread) => normalizeInteractThread(thread)).filter((thread): thread is InteractThread => thread !== null).map((thread) => [thread.id, thread]));
    const threadsToSave = manifest.interactThreads.filter((thread) => {
      const current = currentThreads.get(thread.id);
      return !current || thread.updatedAt >= current.updatedAt;
    });
    const currentReferences = new Map(existingReferences.filter(isSentenceReference).map((reference) => [reference.id, reference]));
    const currentInsights = new Map(existingInsights.map((insight) => [insight.word.trim(), insight]));
    const currentExplanations = new Map(existingExplanations.map((explanation) => [`${explanation.fragment.trim()}\u0000${explanation.targetWord?.trim() ?? ''}`, explanation]));
    const currentTutor = new Map(existingTutor.map((record) => [record.id, record]));

    // 1) Audios en streaming: se leen y escriben de uno en uno, sin mantener
    //    todos los bytes en memoria.
    const audioByFile = new Map<string, { word: string; mimeType: string }>();
    for (const item of manifest.audio) audioByFile.set(item.file, { word: item.word.trim(), mimeType: item.mimeType });
    const contextualByFile = new Map<string, { metadata: Omit<ContextualAudioBackupEntry, 'file' | 'mimeType'>; mimeType: string }>();
    for (const item of manifest.contextualAudio) {
      const { file: _file, mimeType, ...metadata } = item;
      contextualByFile.set(item.file, { metadata, mimeType });
    }
    const collocationByFile = new Map<string, Omit<CollocationAudioBackupEntry, 'file'>>();
    for (const item of manifest.collocationAudio) {
      const { file: _file, ...metadata } = item;
      collocationByFile.set(item.file, metadata);
    }
    const tutorByFile = new Map<string, Omit<TutorAudioBackupEntry, 'file'>>();
    for (const item of manifest.tutorAudio) {
      const { file: _file, ...metadata } = item;
      tutorByFile.set(item.file, metadata);
    }
    const referenceByFile = new Map<string, Omit<ReferenceAudioBackupEntry, 'file'>>();
    for (const item of manifest.referenceAudio) {
      const { file: _file, ...metadata } = item;
      referenceByFile.set(item.file, metadata);
    }
    const totalAudio = manifest.audio.length + manifest.contextualAudio.length + manifest.collocationAudio.length + manifest.tutorAudio.length + manifest.referenceAudio.length;
    onProgress?.(0, totalAudio);
    await importZipAudio(
      file,
      (name) => {
        const word = audioByFile.get(name);
        if (word) return { mimeType: word.mimeType };
        const contextual = contextualByFile.get(name);
        if (contextual) return { mimeType: contextual.mimeType };
        const collocation = collocationByFile.get(name);
        if (collocation) return { mimeType: collocation.generation.mimeType || 'audio/mpeg' };
        const tutor = tutorByFile.get(name);
        if (tutor) return { mimeType: tutor.mimeType || 'audio/mpeg' };
        const reference = referenceByFile.get(name);
        if (reference) return { mimeType: reference.mimeType || 'audio/mpeg' };
        return null;
      },
      async (name, audio) => {
        const word = audioByFile.get(name);
        if (word) {
          await putValue(database, DATABASE_STORES.insightAudio, audio, word.word);
          return;
        }
        const contextual = contextualByFile.get(name);
        if (contextual) {
          await putValue(database, DATABASE_STORES.contextualAudio, { ...contextual.metadata, audio } satisfies ContextualAudioRecord, contextual.metadata.explanationKey);
          return;
        }
        const collocation = collocationByFile.get(name);
        if (collocation) {
          await putValue(database, DATABASE_STORES.collocationAudio, { ...collocation, audio } satisfies CollocationAudioRecord, collocation.key);
          return;
        }
        const tutor = tutorByFile.get(name);
        if (tutor) {
          await putValue(database, DATABASE_STORES.tutorAudio, { ...tutor, audio } satisfies TutorAudioRecord, tutor.key);
          return;
        }
        const reference = referenceByFile.get(name);
        if (reference) {
          if (audio.size !== reference.bytes) throw new Error('El audio TTS del backup está incompleto.');
          if (await sha256Hex(audio) !== reference.sha256) throw new Error('El audio TTS del backup no coincide con su checksum.');
          await putValue(database, DATABASE_STORES.referenceAudio, { ...reference, audio } satisfies ReferenceAudioRecord, reference.key);
          return;
        }
      },
      totalAudio,
      onProgress ? (progress) => onProgress(progress.done, progress.total) : undefined,
    );

    // 2) Metadatos en una transacción (son pequeños comparados con el audio).
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction([
        DATABASE_STORES.wordInsights,
        DATABASE_STORES.wordEvents,
        DATABASE_STORES.wordRecords,
        DATABASE_STORES.srsCards,
        DATABASE_STORES.srsReviewLogs,
        DATABASE_STORES.appMeta,
        DATABASE_STORES.contextualExplanations,
        DATABASE_STORES.contextualActivity,
        DATABASE_STORES.collocations,
        DATABASE_STORES.collocationActivity,
        DATABASE_STORES.tutorExplanations,
        DATABASE_STORES.sessionTranslations,
        DATABASE_STORES.wordReferences,
        DATABASE_STORES.sessionSentenceIndex,
        DATABASE_STORES.interactErrorLog,
      ], 'readwrite');
      if (manifest.dictionary) transaction.objectStore(DATABASE_STORES.appMeta).put(manifest.dictionary, BACKUP_DICTIONARY_KEY);
      for (const insight of manifest.insights) {
        const key = insight.word.trim();
        const currentAt = currentInsights.get(key)?.generation?.generatedAt ?? '';
        if (!currentAt || (insight.generation?.generatedAt ?? '') >= currentAt) transaction.objectStore(DATABASE_STORES.wordInsights).put(insight, key);
      }
      for (const explanation of manifest.contextualExplanations) {
        const key = `${explanation.fragment.trim()}\u0000${explanation.targetWord?.trim() ?? ''}`;
        const currentAt = currentExplanations.get(key)?.generation?.generatedAt ?? '';
        if (!currentAt || explanation.generation.generatedAt >= currentAt) transaction.objectStore(DATABASE_STORES.contextualExplanations).put(explanation, key);
      }
      for (const set of manifest.collocations) transaction.objectStore(DATABASE_STORES.collocations).put(set, set.word.trim());
      for (const activity of manifest.collocationActivity) transaction.objectStore(DATABASE_STORES.collocationActivity).put(activity, activity.key);
      for (const explanation of manifest.tutorExplanations) {
        const currentAt = currentTutor.get(explanation.id)?.generatedAt ?? '';
        if (!currentAt || explanation.generatedAt >= currentAt) transaction.objectStore(DATABASE_STORES.tutorExplanations).put(explanation, explanation.id);
      }
      for (const incoming of manifest.sentences) {
        const current = currentReferences.get(incoming.id);
        const merged = current ? mergeSentenceReferences(current, incoming) : incoming;
        transaction.objectStore(DATABASE_STORES.wordReferences).put(merged, merged.id);
      }
      // La caché de oraciones es descartable. Al restaurar traducciones hay que
      // reconstruirla para que no quede con textos antiguos.
      transaction.objectStore(DATABASE_STORES.sessionSentenceIndex).clear();
      for (const incoming of manifest.contextualActivity) {
        const current = currentContextualActivity.get(incoming.explanationKey);
        const merged = normalizeContextualActivity({
          ...incoming,
          viewCount: Math.max(current?.viewCount ?? 0, incoming.viewCount),
          audioPlayCount: Math.max(current?.audioPlayCount ?? 0, incoming.audioPlayCount),
          lastViewedAt: [current?.lastViewedAt, incoming.lastViewedAt].filter((value): value is string => Boolean(value)).sort().at(-1) ?? null,
          lastPlayedAt: [current?.lastPlayedAt, incoming.lastPlayedAt].filter((value): value is string => Boolean(value)).sort().at(-1) ?? null,
        }, incoming.explanationKey);
        transaction.objectStore(DATABASE_STORES.contextualActivity).put(merged, incoming.explanationKey);
      }
      for (const event of manifest.events) transaction.objectStore(DATABASE_STORES.wordEvents).put(event, event.id);
      for (const record of importedRecords) {
        const merged = mergeRecord(currentRecords.get(record.word), record);
        transaction.objectStore(DATABASE_STORES.wordRecords).put(merged, merged.word.trim());
      }
      for (const card of manifest.srs?.cards ?? []) {
        const current = currentSrsCards.get(card.word);
        const currentDate = current?.card.lastReview ?? current?.suspendedAt ?? current?.enrolledAt ?? '';
        const incomingDate = card.card.lastReview ?? card.suspendedAt ?? card.enrolledAt;
        transaction.objectStore(DATABASE_STORES.srsCards).put(!current || incomingDate >= currentDate ? card : current, card.word);
      }
      for (const log of manifest.srs?.logs ?? []) transaction.objectStore(DATABASE_STORES.srsReviewLogs).put(log, log.id);
      for (const translation of manifest.sessionTranslations ?? []) transaction.objectStore(DATABASE_STORES.sessionTranslations).put(translation, translation.sessionId);
      // Clave estable para que restaurar dos veces el mismo backup no duplique patrones.
      for (const entry of manifest.interactReasonLog) {
        const { id: _id, ...pattern } = entry;
        transaction.objectStore(DATABASE_STORES.interactErrorLog).put(pattern, `${entry.threadId}:${entry.turnId}:${entry.kind}:${entry.title}`);
      }
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('No se pudo restaurar el backup.'));
      transaction.onabort = () => reject(transaction.error ?? new Error('La restauración fue cancelada.'));
    });
    // Las conversaciones se escriben con el esquema normalizado (metadatos +
    // turnos), reemplazando los turnos existentes para no dejar restos.
    for (const thread of threadsToSave) await saveInteractThread(thread);
    if (manifest.readerState) restoreReaderState(manifest.readerState);
    if (manifest.aiSettings) saveAiSettings(manifest.aiSettings);
    if (manifest.srs) saveSrsSettings(manifest.srs.settings);
    if (manifest.listening) restoreListeningData(manifest.listening);
    markBackupComplete();
    onProgress?.(totalAudio, totalAudio);
    return { words: importedRecords.length, dictionaryWords: manifest.dictionary?.entries.length ?? 0, audio: manifest.audio.length + manifest.contextualAudio.length + manifest.collocationAudio.length + manifest.tutorAudio.length + manifest.referenceAudio.length, events: manifest.events.length, reviews: manifest.srs?.logs.length ?? 0, collocations: manifest.collocations.length, collocationAudio: manifest.collocationAudio.length, tutorExplanations: manifest.tutorExplanations.length, tutorAudio: manifest.tutorAudio.length, sentences: manifest.sentences.length, referenceAudio: manifest.referenceAudio.length, ...threadUsageSummary(manifest.interactThreads) };
  } finally {
    database.close();
  }
}

// Comprueba un ZIP sin escribir nada: valida el manifiesto, el diccionario y que
// todos los audios referenciados existen. Sirve para confirmar que un backup
// restaurará correctamente antes de tocar los datos.
export async function verifyEnrichmentBackup(file: File): Promise<EnrichmentBackupSummary> {
  const scanned = await readZipEntry(file, MANIFEST_NAME);
  const manifest = parseBackupManifest(JSON.parse(strFromU8(scanned.data)) as unknown);
  const missing: string[] = [];
  for (const item of manifest.audio) if (!scanned.names.has(item.file)) missing.push(item.word);
  for (const item of manifest.contextualAudio) if (!scanned.names.has(item.file)) missing.push(item.explanationKey);
  for (const item of manifest.collocationAudio) if (!scanned.names.has(item.file)) missing.push(item.key);
  for (const item of manifest.tutorAudio) if (!scanned.names.has(item.file)) missing.push(item.key);
  for (const item of manifest.referenceAudio) if (!scanned.names.has(item.file)) missing.push(item.key);
  if (missing.length) throw new Error(`El backup está incompleto: faltan ${missing.length} audios.`);
  return { words: Math.max(manifest.records.length, manifest.insights.length), dictionaryWords: manifest.dictionary?.entries.length ?? 0, audio: manifest.audio.length + manifest.contextualAudio.length + manifest.collocationAudio.length + manifest.tutorAudio.length + manifest.referenceAudio.length, events: manifest.events.length, reviews: manifest.srs?.logs.length ?? 0, collocations: manifest.collocations.length, collocationAudio: manifest.collocationAudio.length, tutorExplanations: manifest.tutorExplanations.length, tutorAudio: manifest.tutorAudio.length, sentences: manifest.sentences.length, referenceAudio: manifest.referenceAudio.length, ...threadUsageSummary(manifest.interactThreads) };
}

function putValue(database: IDBDatabase, store: string, value: unknown, key: IDBValidKey): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = database.transaction(store, 'readwrite').objectStore(store).put(value, key);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error ?? new Error('No se pudo guardar en la base local.'));
  });
}
