import type { SentenceUnit } from '../domain/sentence-units';
import {
  createSentenceReference,
  isSentenceReference,
  mergeSentenceReferences,
  removeWordFromReference,
  type SentenceAudio,
  type SentenceReference,
  type SentenceSource,
} from '../domain/word-references';
import { markBackupDirty } from './backup-status';
import { DATABASE_STORES, openMoReaderDatabase } from './database';

function requestResult<T>(request: IDBRequest<T>, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error(message));
  });
}

function validReferences(values: readonly unknown[]): SentenceReference[] {
  return values.filter(isSentenceReference);
}

function writeReferences(database: IDBDatabase, references: readonly SentenceReference[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(DATABASE_STORES.wordReferences, 'readwrite');
    const store = transaction.objectStore(DATABASE_STORES.wordReferences);
    for (const reference of references) store.put(reference, reference.id);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('No se pudieron guardar las oraciones.'));
    transaction.onabort = () => reject(transaction.error ?? new Error('El guardado de oraciones fue cancelado.'));
  });
}

export async function loadReferencesForWord(word: string): Promise<SentenceReference[]> {
  const target = word.trim();
  if (!target || typeof indexedDB === 'undefined') return [];
  const database = await openMoReaderDatabase();
  try {
    const store = database.transaction(DATABASE_STORES.wordReferences, 'readonly').objectStore(DATABASE_STORES.wordReferences);
    const result = await requestResult(store.index('words').getAll(target), 'No se pudieron recuperar las oraciones de la palabra.');
    return validReferences(result).sort((left, right) => left.createdAt.localeCompare(right.createdAt));
  } finally {
    database.close();
  }
}

export async function loadAllReferences(): Promise<SentenceReference[]> {
  if (typeof indexedDB === 'undefined') return [];
  const database = await openMoReaderDatabase();
  try {
    const result = await requestResult(
      database.transaction(DATABASE_STORES.wordReferences, 'readonly').objectStore(DATABASE_STORES.wordReferences).getAll(),
      'No se pudieron recuperar las oraciones guardadas.',
    );
    return validReferences(result);
  } finally {
    database.close();
  }
}

/**
 * Palabras que tienen al menos una oración guardada. Usa el índice multiEntry
 * `words` para no cargar los registros completos.
 */
export async function loadReferencedWords(): Promise<Set<string>> {
  if (typeof indexedDB === 'undefined') return new Set();
  const database = await openMoReaderDatabase();
  try {
    const store = database.transaction(DATABASE_STORES.wordReferences, 'readonly').objectStore(DATABASE_STORES.wordReferences);
    const words = new Set<string>();
    await new Promise<void>((resolve, reject) => {
      const cursor = store.index('words').openKeyCursor();
      cursor.onsuccess = () => {
        const entry = cursor.result;
        if (!entry) {
          resolve();
          return;
        }
        if (typeof entry.key === 'string' && entry.key.trim()) words.add(entry.key);
        entry.continue();
      };
      cursor.onerror = () => reject(cursor.error ?? new Error('No se pudieron recuperar las palabras con oraciones.'));
    });
    return words;
  } finally {
    database.close();
  }
}

export async function loadReference(id: string): Promise<SentenceReference | null> {
  const target = id.trim();
  if (!target || typeof indexedDB === 'undefined') return null;
  const database = await openMoReaderDatabase();
  try {
    const result = await requestResult(
      database.transaction(DATABASE_STORES.wordReferences, 'readonly').objectStore(DATABASE_STORES.wordReferences).get(target),
      'No se pudo recuperar la oración.',
    );
    return isSentenceReference(result) ? result : null;
  } finally {
    database.close();
  }
}

export async function saveReferences(references: readonly SentenceReference[]): Promise<void> {
  const valid = references.filter(isSentenceReference);
  if (valid.length === 0 || typeof indexedDB === 'undefined') return;
  const database = await openMoReaderDatabase();
  try {
    await writeReferences(database, valid);
  } finally {
    database.close();
  }
  markBackupDirty();
}

export async function mergeReferences(incoming: readonly SentenceReference[]): Promise<SentenceReference[]> {
  const byId = new Map<string, SentenceReference>();
  for (const reference of incoming) {
    if (!isSentenceReference(reference)) continue;
    const current = byId.get(reference.id);
    byId.set(reference.id, current ? mergeSentenceReferences(current, reference) : reference);
  }
  if (byId.size === 0 || typeof indexedDB === 'undefined') return [];

  const database = await openMoReaderDatabase();
  try {
    const ids = [...byId.keys()];
    const readStore = database.transaction(DATABASE_STORES.wordReferences, 'readonly').objectStore(DATABASE_STORES.wordReferences);
    const existing = await Promise.all(ids.map((id) => requestResult(readStore.get(id), 'No se pudo preparar la fusión de oraciones.')));
    const merged = ids.map((id, index) => {
      const current = existing[index];
      const next = byId.get(id)!;
      return isSentenceReference(current) ? mergeSentenceReferences(current, next) : next;
    });
    await writeReferences(database, merged);
    markBackupDirty();
    return merged;
  } finally {
    database.close();
  }
}

export async function upsertReferenceForWord(
  word: string,
  sentence: SentenceUnit,
  session: Omit<SentenceSource, 'start' | 'end' | 'lastSeenAt'>,
  now = new Date().toISOString(),
): Promise<SentenceReference> {
  const reference = createSentenceReference({ word, sentence, session, now });
  const [merged] = await mergeReferences([reference]);
  return merged ?? reference;
}

export async function updateReferenceAudio(referenceId: string, audio: SentenceAudio): Promise<SentenceReference | null> {
  const current = await loadReference(referenceId);
  if (!current) return null;
  const updated: SentenceReference = { ...current, audio, updatedAt: new Date().toISOString() };
  await saveReferences([updated]);
  return updated;
}

export async function deleteReference(id: string): Promise<void> {
  const target = id.trim();
  if (!target || typeof indexedDB === 'undefined') return;
  const database = await openMoReaderDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(DATABASE_STORES.wordReferences, 'readwrite');
      transaction.objectStore(DATABASE_STORES.wordReferences).delete(target);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('No se pudo borrar la oración.'));
      transaction.onabort = () => reject(transaction.error ?? new Error('El borrado de la oración fue cancelado.'));
    });
  } finally {
    database.close();
  }
  markBackupDirty();
}

/**
 * Quita una palabra del banco. Si la oración se queda sin palabras
 * consultadas, se elimina la referencia. El audio TTS huérfano se limpia en el
 * hito de TTS.
 */
export async function deleteReferencesForWord(word: string): Promise<void> {
  const target = word.trim();
  if (!target) return;
  const references = await loadReferencesForWord(target);
  if (references.length === 0) return;

  const database = await openMoReaderDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(DATABASE_STORES.wordReferences, 'readwrite');
      const store = transaction.objectStore(DATABASE_STORES.wordReferences);
      for (const reference of references) {
        const updated = removeWordFromReference(reference, target);
        if (updated) store.put(updated, updated.id);
        else store.delete(reference.id);
      }
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('No se pudieron borrar las oraciones de la palabra.'));
      transaction.onabort = () => reject(transaction.error ?? new Error('El borrado de oraciones fue cancelado.'));
    });
  } finally {
    database.close();
  }
  markBackupDirty();
}
