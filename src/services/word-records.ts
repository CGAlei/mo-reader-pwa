import type { DictionaryEntry } from '../domain/models';
import type { WordCollectionStatus, WordEventType, WordInsight, WordInteractionEvent, WordLinguistics, WordRecord } from '../domain/enrichment';
import { markBackupDirty } from './backup-status';
import { DATABASE_STORES, openMoReaderDatabase } from './database';

const MIGRATION_KEY = 'word-records-backfill-v1';
const TAP_DEDUPE_MS = 3_000;

export function normalizeWordRecord(record: Partial<WordRecord> & Pick<WordRecord, 'word'>): WordRecord {
  return {
    version: 2,
    word: record.word,
    pinyin: record.pinyin ?? '',
    meaning: record.meaning ?? '',
    lexicalStatus: record.lexicalStatus,
    lexicalProvider: record.lexicalProvider,
    lexicalModel: record.lexicalModel,
    lexicalGeneratedAt: record.lexicalGeneratedAt,
    firstSeenAt: record.firstSeenAt ?? new Date(0).toISOString(),
    lastSeenAt: record.lastSeenAt ?? record.firstSeenAt ?? new Date(0).toISOString(),
    lastTapAt: record.lastTapAt,
    tapCount: record.tapCount ?? 0,
    longPressCount: record.longPressCount ?? 0,
    insightGenerationCount: record.insightGenerationCount ?? 0,
    audioPlayCount: record.audioPlayCount ?? 0,
    interestScore: record.interestScore ?? 0,
    favorite: record.favorite ?? false,
    tags: Array.isArray(record.tags) ? [...new Set(record.tags.filter((tag): tag is string => typeof tag === 'string').map((tag) => tag.trim()).filter(Boolean))] : [],
    collectionStatus: record.collectionStatus === 'archived' || record.collectionStatus === 'ignored' ? record.collectionStatus : 'active',
    statusChangedAt: record.statusChangedAt,
    partOfSpeech: Array.isArray(record.partOfSpeech) ? record.partOfSpeech : [],
    semanticTags: Array.isArray(record.semanticTags) ? record.semanticTags.filter((tag): tag is string => typeof tag === 'string') : [],
    relatedWords: Array.isArray(record.relatedWords) ? record.relatedWords.filter((relation) => relation && typeof relation.word === 'string') : [],
    classificationGeneratedAt: record.classificationGeneratedAt,
    hasInsight: record.hasInsight ?? false,
    hasAudio: record.hasAudio ?? false,
    insightGeneratedAt: record.insightGeneratedAt,
    audioGeneratedAt: record.audioGeneratedAt,
    lastAudioPlayedAt: record.lastAudioPlayedAt,
    sessionIds: Array.isArray(record.sessionIds) ? [...new Set(record.sessionIds.filter((sessionId): sessionId is string => typeof sessionId === 'string'))] : [],
  };
}

export function createEmptyWordRecord(word: string, occurredAt: string, entry?: DictionaryEntry): WordRecord {
  return {
    version: 2,
    word,
    pinyin: entry?.pinyin ?? '',
    meaning: entry?.meaning ?? '',
    firstSeenAt: occurredAt,
    lastSeenAt: occurredAt,
    tapCount: 0,
    longPressCount: 0,
    insightGenerationCount: 0,
    audioPlayCount: 0,
    interestScore: 0,
    favorite: false,
    tags: [],
    collectionStatus: 'active',
    partOfSpeech: [],
    semanticTags: [],
    relatedWords: [],
    hasInsight: false,
    hasAudio: false,
    sessionIds: [],
  };
}

function applyEvent(record: WordRecord, event: WordInteractionEvent, entry?: DictionaryEntry): WordRecord {
  const next: WordRecord = {
    ...record,
    pinyin: entry?.pinyin || record.pinyin,
    meaning: entry?.meaning || record.meaning,
    firstSeenAt: record.firstSeenAt < event.occurredAt ? record.firstSeenAt : event.occurredAt,
    lastSeenAt: record.lastSeenAt > event.occurredAt ? record.lastSeenAt : event.occurredAt,
    sessionIds: event.sessionId && !record.sessionIds.includes(event.sessionId) ? [...record.sessionIds, event.sessionId] : record.sessionIds,
  };
  switch (event.type) {
    case 'word_tapped':
      next.tapCount += 1;
      next.interestScore += 1;
      next.lastTapAt = event.occurredAt;
      break;
    case 'word_card_opened':
      next.longPressCount += 1;
      next.interestScore += 3;
      break;
    case 'lexical_generated':
      next.interestScore += 2;
      next.lexicalStatus = entry?.lexicalStatus ?? 'provisional';
      next.lexicalProvider = event.provider;
      next.lexicalModel = event.model;
      next.lexicalGeneratedAt = event.occurredAt;
      break;
    case 'insight_generated':
      next.insightGenerationCount += 1;
      next.interestScore += 4;
      next.hasInsight = true;
      next.insightGeneratedAt = event.occurredAt;
      if (event.linguistics) {
        next.partOfSpeech = event.linguistics.partOfSpeech;
        next.semanticTags = event.linguistics.semanticTags;
        next.relatedWords = event.linguistics.relatedWords;
        next.classificationGeneratedAt = event.linguistics.generation?.generatedAt ?? event.occurredAt;
      }
      break;
    case 'audio_generated':
      next.hasAudio = true;
      next.audioGeneratedAt = event.occurredAt;
      break;
    case 'audio_played':
      next.audioPlayCount += 1;
      next.interestScore += 2;
      next.lastAudioPlayedAt = event.occurredAt;
      break;
    case 'favorite_changed':
      if (typeof event.favorite === 'boolean') next.favorite = event.favorite;
      break;
    case 'organization_changed':
      if (event.tags) next.tags = [...new Set(event.tags.map((tag) => tag.trim()).filter(Boolean))];
      if (event.collectionStatus) {
        next.collectionStatus = event.collectionStatus;
        next.statusChangedAt = event.occurredAt;
      }
      break;
    case 'classification_updated':
      if (event.linguistics) {
        next.partOfSpeech = event.linguistics.partOfSpeech;
        next.semanticTags = event.linguistics.semanticTags;
        next.relatedWords = event.linguistics.relatedWords;
        next.classificationGeneratedAt = event.linguistics.generation?.generatedAt ?? event.occurredAt;
      }
      break;
  }
  return next;
}

export interface RecordInteractionInput {
  type: WordEventType;
  entry: DictionaryEntry;
  sessionId?: string;
  provider?: string;
  model?: string;
  costUsd?: number;
  favorite?: boolean;
  tags?: string[];
  collectionStatus?: WordCollectionStatus;
  linguistics?: WordLinguistics;
}

export async function recordWordInteraction(input: RecordInteractionInput): Promise<WordRecord> {
  const occurredAt = new Date().toISOString();
  const event: WordInteractionEvent = { id: crypto.randomUUID(), type: input.type, word: input.entry.hanzi, sessionId: input.sessionId, occurredAt, provider: input.provider, model: input.model, costUsd: input.costUsd, favorite: input.favorite, tags: input.tags, collectionStatus: input.collectionStatus, linguistics: input.linguistics };
  const database = await openMoReaderDatabase();
  try {
    const result = await new Promise<WordRecord>((resolve, reject) => {
      const transaction = database.transaction([DATABASE_STORES.wordRecords, DATABASE_STORES.wordEvents], 'readwrite');
      const recordStore = transaction.objectStore(DATABASE_STORES.wordRecords);
      const request = recordStore.get(input.entry.hanzi.trim());
      let nextRecord: WordRecord;
      request.onsuccess = () => {
        const current = request.result ? normalizeWordRecord(request.result as WordRecord) : createEmptyWordRecord(input.entry.hanzi, occurredAt, input.entry);
        if ((current.collectionStatus === 'archived' || current.collectionStatus === 'ignored') && input.type !== 'organization_changed' && input.type !== 'favorite_changed' && input.type !== 'classification_updated') {
          nextRecord = current;
          return;
        }
        if (input.type === 'word_tapped' && current.lastTapAt && Date.parse(occurredAt) - Date.parse(current.lastTapAt) < TAP_DEDUPE_MS) {
          nextRecord = { ...current, pinyin: input.entry.pinyin || current.pinyin, meaning: input.entry.meaning || current.meaning };
          return;
        }
        nextRecord = applyEvent(current, event, input.entry);
        recordStore.put(nextRecord, nextRecord.word.trim());
        transaction.objectStore(DATABASE_STORES.wordEvents).put(event, event.id);
      };
      request.onerror = () => reject(request.error ?? new Error('No se pudo actualizar la palabra.'));
      transaction.oncomplete = () => resolve(nextRecord!);
      transaction.onerror = () => reject(transaction.error ?? new Error('No se pudo registrar la interacción.'));
    });
    markBackupDirty();
    return result;
  } finally {
    database.close();
  }
}

export async function getAllWordRecords(): Promise<WordRecord[]> {
  const database = await openMoReaderDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const request = database.transaction(DATABASE_STORES.wordRecords, 'readonly').objectStore(DATABASE_STORES.wordRecords).getAll();
      request.onsuccess = () => resolve((request.result as WordRecord[]).map(normalizeWordRecord));
      request.onerror = () => reject(request.error ?? new Error('No se pudo leer la colección de palabras.'));
    });
  } finally {
    database.close();
  }
}

export async function setWordFavorite(record: WordRecord, favorite: boolean): Promise<WordRecord> {
  return recordWordInteraction({
    type: 'favorite_changed',
    entry: { hanzi: record.word, pinyin: record.pinyin, meaning: record.meaning, hoverCount: 0 },
    favorite,
  });
}

export async function updateWordOrganization(record: WordRecord, tags: string[], collectionStatus: WordCollectionStatus): Promise<WordRecord> {
  return recordWordInteraction({
    type: 'organization_changed',
    entry: { hanzi: record.word, pinyin: record.pinyin, meaning: record.meaning, hoverCount: 0 },
    tags,
    collectionStatus,
  });
}

export async function setWordLinguistics(record: WordRecord, linguistics: WordLinguistics): Promise<WordRecord> {
  return recordWordInteraction({
    type: 'classification_updated',
    entry: { hanzi: record.word, pinyin: record.pinyin, meaning: record.meaning, hoverCount: 0 },
    provider: linguistics.generation?.provider,
    model: linguistics.generation?.model,
    costUsd: linguistics.generation?.costUsd,
    linguistics,
  });
}

export async function deleteWordPermanently(word: string): Promise<void> {
  const database = await openMoReaderDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction([DATABASE_STORES.wordRecords, DATABASE_STORES.wordInsights, DATABASE_STORES.insightAudio, DATABASE_STORES.wordEvents, DATABASE_STORES.srsCards, DATABASE_STORES.srsReviewLogs], 'readwrite');
      transaction.objectStore(DATABASE_STORES.wordRecords).delete(word.trim());
      transaction.objectStore(DATABASE_STORES.wordInsights).delete(word.trim());
      transaction.objectStore(DATABASE_STORES.insightAudio).delete(word.trim());
      transaction.objectStore(DATABASE_STORES.srsCards).delete(word.trim());
      const events = transaction.objectStore(DATABASE_STORES.wordEvents).openCursor();
      events.onsuccess = () => {
        const cursor = events.result;
        if (!cursor) return;
        const event = cursor.value as WordInteractionEvent;
        if (event.word === word) cursor.delete();
        cursor.continue();
      };
      const reviews = transaction.objectStore(DATABASE_STORES.srsReviewLogs).openCursor();
      reviews.onsuccess = () => {
        const cursor = reviews.result;
        if (!cursor) return;
        if ((cursor.value as { word?: unknown }).word === word) cursor.delete();
        cursor.continue();
      };
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('No se pudo eliminar la palabra.'));
      transaction.onabort = () => reject(transaction.error ?? new Error('La eliminación fue cancelada.'));
    });
    markBackupDirty();
  } finally {
    database.close();
  }
}

export async function migrateWordRecords(): Promise<void> {
  const database = await openMoReaderDatabase();
  try {
    const marker = await new Promise<unknown>((resolve, reject) => {
      const request = database.transaction(DATABASE_STORES.appMeta, 'readonly').objectStore(DATABASE_STORES.appMeta).get(MIGRATION_KEY);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    if (marker) return;

    const transaction = database.transaction([DATABASE_STORES.wordInsights, DATABASE_STORES.wordEvents, DATABASE_STORES.insightAudio, DATABASE_STORES.wordRecords], 'readonly');
    const read = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const [insights, events, audioKeys, existing] = await Promise.all([
      read(transaction.objectStore(DATABASE_STORES.wordInsights).getAll()) as Promise<WordInsight[]>,
      read(transaction.objectStore(DATABASE_STORES.wordEvents).getAll()) as Promise<WordInteractionEvent[]>,
      read(transaction.objectStore(DATABASE_STORES.insightAudio).getAllKeys()),
      read(transaction.objectStore(DATABASE_STORES.wordRecords).getAll()).then((items) => (items as WordRecord[]).map(normalizeWordRecord)),
    ]);
    const records = new Map(existing.map((record) => [record.word, record]));
    for (const insight of insights) {
      const record = records.get(insight.word) ?? createEmptyWordRecord(insight.word, insight.generation.generatedAt, { hanzi: insight.word, pinyin: insight.pinyin, meaning: '', hoverCount: 0 });
      records.set(insight.word, { ...record, pinyin: insight.pinyin || record.pinyin, hasInsight: true, insightGeneratedAt: insight.generation.generatedAt });
    }
    for (const event of [...events].sort((left, right) => left.occurredAt.localeCompare(right.occurredAt))) {
      const record = records.get(event.word) ?? createEmptyWordRecord(event.word, event.occurredAt);
      records.set(event.word, applyEvent(record, event));
    }
    for (const key of audioKeys) {
      if (typeof key !== 'string') continue;
      const record = records.get(key) ?? createEmptyWordRecord(key, new Date(0).toISOString());
      records.set(key, { ...record, hasAudio: true });
    }
    await new Promise<void>((resolve, reject) => {
      const write = database.transaction([DATABASE_STORES.wordRecords, DATABASE_STORES.appMeta], 'readwrite');
      const store = write.objectStore(DATABASE_STORES.wordRecords);
      for (const record of records.values()) store.put(record, record.word.trim());
      write.objectStore(DATABASE_STORES.appMeta).put({ completedAt: new Date().toISOString() }, MIGRATION_KEY);
      write.oncomplete = () => resolve();
      write.onerror = () => reject(write.error ?? new Error('No se pudo migrar la colección de palabras.'));
    });
  } finally {
    database.close();
  }
}
