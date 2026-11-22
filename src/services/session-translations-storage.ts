import { DATABASE_STORES, openMoReaderDatabase } from './database';
import { assertTranslationsClean } from '../domain/subtitle-integrity';
import type { SessionTranslationResult } from './session-translation';
import { deleteSessionSentenceIndex } from './session-sentence-index';

export interface StoredSessionTranslation {
  version: 1;
  sessionId: string;
  updatedAt: string;
  result: SessionTranslationResult;
}

function requestResult<T>(request: IDBRequest<T>, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error(message));
  });
}

function transactionDone(transaction: IDBTransaction, message: string): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error(message));
    transaction.onabort = () => reject(transaction.error ?? new Error(message));
  });
}

export async function saveSessionTranslation(sessionId: string, result: SessionTranslationResult): Promise<void> {
  if (!sessionId.trim()) throw new Error('La sesión no tiene identificador.');
  // Puerta única: nunca se guarda una traducción con caracteres chinos.
  assertTranslationsClean(result.segments.map((segment) => segment.translation));
  const database = await openMoReaderDatabase();
  try {
    const record: StoredSessionTranslation = {
      version: 1,
      sessionId: sessionId.trim(),
      updatedAt: new Date().toISOString(),
      result,
    };
    const transaction = database.transaction(DATABASE_STORES.sessionTranslations, 'readwrite');
    transaction.objectStore(DATABASE_STORES.sessionTranslations).put(record, record.sessionId);
    await transactionDone(transaction, 'No se pudo guardar la traducción en el dispositivo.');
  } finally {
    database.close();
  }
  await deleteSessionSentenceIndex(sessionId.trim());
}

export async function loadSessionTranslation(sessionId: string): Promise<SessionTranslationResult | null> {
  if (!sessionId.trim()) return null;
  if (typeof indexedDB === 'undefined') return null;
  const database = await openMoReaderDatabase();
  try {
    const record = await requestResult(
      database.transaction(DATABASE_STORES.sessionTranslations, 'readonly').objectStore(DATABASE_STORES.sessionTranslations).get(sessionId.trim()),
      'No se pudo leer la traducción guardada.',
    ) as StoredSessionTranslation | undefined;
    if (!record || record.version !== 1 || !Array.isArray(record.result?.segments)) return null;
    return record.result;
  } finally {
    database.close();
  }
}

export async function deleteSessionTranslation(sessionId: string): Promise<void> {
  const database = await openMoReaderDatabase();
  try {
    const transaction = database.transaction(DATABASE_STORES.sessionTranslations, 'readwrite');
    transaction.objectStore(DATABASE_STORES.sessionTranslations).delete(sessionId.trim());
    await transactionDone(transaction, 'No se pudo eliminar la traducción guardada.');
  } finally {
    database.close();
  }
  await deleteSessionSentenceIndex(sessionId.trim());
}
