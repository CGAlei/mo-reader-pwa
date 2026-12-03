import { createEmptyCard, fsrs, Rating, type Card, type CardInput, type Grade } from 'ts-fsrs';
import type { DictionaryEntry } from '../domain/models';
import { DEFAULT_SRS_SETTINGS, normalizeSrsSettings, type SrsCardRecord, type SrsRating, type SrsReviewLogRecord, type SrsSettings, type StoredFsrsCard } from '../domain/srs';
import { markBackupDirty } from './backup-status';
import { DATABASE_STORES, openMoReaderDatabase } from './database';
import { createEmptyWordRecord } from './word-records';

const SETTINGS_KEY = 'mo-reader-srs-settings-v1';

function serializeCard(card: Card): StoredFsrsCard {
  return { due: card.due.toISOString(), stability: card.stability, difficulty: card.difficulty, elapsedDays: card.elapsed_days, scheduledDays: card.scheduled_days, learningSteps: card.learning_steps, reps: card.reps, lapses: card.lapses, state: card.state, lastReview: card.last_review?.toISOString() };
}

function deserializeCard(card: StoredFsrsCard): CardInput {
  return { due: card.due, stability: card.stability, difficulty: card.difficulty, elapsed_days: card.elapsedDays, scheduled_days: card.scheduledDays, learning_steps: card.learningSteps, reps: card.reps, lapses: card.lapses, state: card.state, last_review: card.lastReview };
}

export function normalizeSrsCard(input: SrsCardRecord): SrsCardRecord {
  return { ...input, version: 1, active: input.active !== false };
}

export function loadSrsSettings(): SrsSettings {
  try {
    const parsed = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null') as Partial<SrsSettings> | null;
    return normalizeSrsSettings(parsed);
  } catch { return { ...DEFAULT_SRS_SETTINGS }; }
}

export function saveSrsSettings(settings: SrsSettings): void {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(normalizeSrsSettings(settings)));
  markBackupDirty();
}

export async function getAllSrsCards(): Promise<SrsCardRecord[]> {
  const database = await openMoReaderDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const request = database.transaction(DATABASE_STORES.srsCards, 'readonly').objectStore(DATABASE_STORES.srsCards).getAll();
      request.onsuccess = () => resolve((request.result as SrsCardRecord[]).map(normalizeSrsCard));
      request.onerror = () => reject(request.error ?? new Error('No se pudieron leer las tarjetas de repaso.'));
    });
  } finally { database.close(); }
}

/**
 * Activa o suspende el repaso de una palabra. Al activar desde una ficha que
 * no pertenece todavía a la colección, crea también el registro activo: la
 * cola de repaso filtra por `WordRecord.collectionStatus === 'active'`, así que
 * una tarjeta sin registro nunca aparecería. Desactivar nunca borra la tarjeta:
 * conserva el progreso FSRS para poder reanudarlo.
 */
export async function setWordReviewActive(word: string, active: boolean, entry?: DictionaryEntry): Promise<SrsCardRecord> {
  const key = word.trim();
  const database = await openMoReaderDatabase();
  const now = new Date();
  const ensureWordRecord = active && Boolean(entry) && key.length > 0;
  try {
    const result = await new Promise<SrsCardRecord>((resolve, reject) => {
      const transaction = database.transaction(
        ensureWordRecord ? [DATABASE_STORES.srsCards, DATABASE_STORES.wordRecords] : DATABASE_STORES.srsCards,
        'readwrite',
      );
      const store = transaction.objectStore(DATABASE_STORES.srsCards);
      if (ensureWordRecord) {
        const records = transaction.objectStore(DATABASE_STORES.wordRecords);
        const recordRequest = records.get(key);
        recordRequest.onsuccess = () => {
          if (!recordRequest.result) records.put(createEmptyWordRecord(key, now.toISOString(), entry), key);
        };
      }
      const request = store.get(key);
      let next: SrsCardRecord;
      request.onsuccess = () => {
        const current = request.result as SrsCardRecord | undefined;
        next = current
          ? { ...normalizeSrsCard(current), active, suspendedAt: active ? undefined : now.toISOString() }
          : { version: 1, word: key, enrolledAt: now.toISOString(), active, suspendedAt: active ? undefined : now.toISOString(), card: serializeCard(createEmptyCard(now)) };
        store.put(next, next.word);
      };
      transaction.oncomplete = () => resolve(next!);
      transaction.onerror = () => reject(transaction.error ?? new Error('No se pudo actualizar el repaso.'));
    });
    markBackupDirty();
    return result;
  } finally { database.close(); }
}

const RATINGS: Record<SrsRating, Grade> = { again: Rating.Again, hard: Rating.Hard, good: Rating.Good, easy: Rating.Easy };

function schedulerFor(settings: SrsSettings) {
  return fsrs({ request_retention: settings.requestRetention, maximum_interval: 36_500, enable_fuzz: false, enable_short_term: true, learning_steps: ['1m', '10m'], relearning_steps: ['10m'] });
}

export function previewReviewIntervals(record: SrsCardRecord, settings: SrsSettings, now = new Date()): Record<SrsRating, number> {
  const scheduler = schedulerFor(settings);
  return Object.fromEntries(Object.entries(RATINGS).map(([rating, grade]) => {
    const result = scheduler.next(deserializeCard(record.card), now, grade);
    return [rating, Math.max(0, result.card.due.getTime() - now.getTime())];
  })) as Record<SrsRating, number>;
}

export async function reviewSrsCard(record: SrsCardRecord, rating: SrsRating, settings: SrsSettings, now = new Date()): Promise<{ card: SrsCardRecord; log: SrsReviewLogRecord }> {
  const scheduler = schedulerFor(settings);
  const result = scheduler.next(deserializeCard(record.card), now, RATINGS[rating]);
  const card: SrsCardRecord = { ...record, active: true, card: serializeCard(result.card) };
  const log: SrsReviewLogRecord = { version: 1, id: crypto.randomUUID(), word: record.word, rating, reviewedAt: now.toISOString(), previousDue: record.card.due, nextDue: card.card.due, scheduledDays: card.card.scheduledDays, state: card.card.state };
  const database = await openMoReaderDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction([DATABASE_STORES.srsCards, DATABASE_STORES.srsReviewLogs], 'readwrite');
      transaction.objectStore(DATABASE_STORES.srsCards).put(card, card.word);
      transaction.objectStore(DATABASE_STORES.srsReviewLogs).put(log, log.id);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('No se pudo guardar la revisión.'));
    });
    markBackupDirty();
    return { card, log };
  } finally { database.close(); }
}
