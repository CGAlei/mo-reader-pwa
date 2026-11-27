import type { SubtitleSegment, WordTiming } from '../domain/models';
import { buildSentenceUnits, type SentenceUnit } from '../domain/sentence-units';
import { DATABASE_STORES, openMoReaderDatabase } from './database';

export interface SessionSentenceIndex {
  version: 1;
  sessionId: string;
  signature: string;
  sentences: SentenceUnit[];
  updatedAt: string;
}

function requestResult<T>(request: IDBRequest<T>, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error(message));
  });
}

export function sessionFileSignature(file: Pick<File, 'size' | 'lastModified'>): string {
  return `${file.size}:${file.lastModified}`;
}

/**
 * Firma de la caché de una sesión. Incluye la transcripción y, si existe, el
 * archivo de traducción. Las traducciones guardadas en IndexedDB invalidan la
 * caché al guardarse o borrarse.
 */
export function sessionSearchSignature(
  transcript: Pick<File, 'size' | 'lastModified'>,
  translation?: Pick<File, 'size' | 'lastModified'> | null,
): string {
  return `${sessionFileSignature(transcript)}:${translation ? sessionFileSignature(translation) : 'none'}`;
}

export function createSessionSentenceIndex(
  sessionId: string,
  signature: string,
  words: readonly WordTiming[],
  segments: readonly SubtitleSegment[] = [],
  now = new Date().toISOString(),
): SessionSentenceIndex {
  return {
    version: 1,
    sessionId,
    signature,
    sentences: buildSentenceUnits(words, segments),
    updatedAt: now,
  };
}

export async function loadSessionSentenceIndex(
  sessionId: string,
  expectedSignature?: string,
): Promise<SessionSentenceIndex | null> {
  const target = sessionId.trim();
  if (!target || typeof indexedDB === 'undefined') return null;
  const database = await openMoReaderDatabase();
  try {
    const result = await requestResult(
      database.transaction(DATABASE_STORES.sessionSentenceIndex, 'readonly').objectStore(DATABASE_STORES.sessionSentenceIndex).get(target),
      'No se pudo recuperar el índice de oraciones de la sesión.',
    );
    if (!result) return null;
    const index = result as SessionSentenceIndex;
    if (index.version !== 1 || index.sessionId !== target || !Array.isArray(index.sentences)) return null;
    if (expectedSignature && index.signature !== expectedSignature) return null;
    return index;
  } finally {
    database.close();
  }
}

export async function saveSessionSentenceIndex(index: SessionSentenceIndex): Promise<void> {
  const sessionId = index.sessionId.trim();
  if (!sessionId) throw new Error('La sesión no tiene un identificador válido.');
  if (typeof indexedDB === 'undefined') return;
  const database = await openMoReaderDatabase();
  try {
    await requestResult(
      database.transaction(DATABASE_STORES.sessionSentenceIndex, 'readwrite').objectStore(DATABASE_STORES.sessionSentenceIndex).put({ ...index, sessionId }, sessionId),
      'No se pudo guardar el índice de oraciones de la sesión.',
    );
  } finally {
    database.close();
  }
}

export async function deleteSessionSentenceIndex(sessionId: string): Promise<void> {
  const target = sessionId.trim();
  if (!target || typeof indexedDB === 'undefined') return;
  const database = await openMoReaderDatabase();
  try {
    await requestResult(
      database.transaction(DATABASE_STORES.sessionSentenceIndex, 'readwrite').objectStore(DATABASE_STORES.sessionSentenceIndex).delete(target),
      'No se pudo borrar el índice de oraciones de la sesión.',
    );
  } finally {
    database.close();
  }
}

/**
 * Vacía todos los índices de oraciones. Se usa al releer la biblioteca: los
 * archivos pueden haber cambiado y el índice es una caché descartable.
 */
export async function clearSessionSentenceIndexes(): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  const database = await openMoReaderDatabase();
  try {
    await requestResult(
      database.transaction(DATABASE_STORES.sessionSentenceIndex, 'readwrite').objectStore(DATABASE_STORES.sessionSentenceIndex).clear(),
      'No se pudieron borrar los índices de oraciones.',
    );
  } finally {
    database.close();
  }
}
