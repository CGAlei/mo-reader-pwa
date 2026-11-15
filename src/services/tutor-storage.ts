import { validateTutorExplanation, type TutorAudioRecord, type TutorExplanationRecord } from '../domain/tutor';
import { DATABASE_STORES, openMoReaderDatabase } from './database';
import { markBackupDirty } from './backup-status';

function requestResult<T>(request: IDBRequest<T>, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error(message));
  });
}

export async function loadTutorExplanation(id: string): Promise<TutorExplanationRecord | null> {
  if (!('indexedDB' in window)) return null;
  const database = await openMoReaderDatabase();
  try {
    const result = await requestResult(
      database.transaction(DATABASE_STORES.tutorExplanations, 'readonly').objectStore(DATABASE_STORES.tutorExplanations).get(id),
      'No se pudo recuperar la explicación del tutor.',
    );
    return validateTutorExplanation(result) ? result : null;
  } finally {
    database.close();
  }
}

export async function loadAllTutorExplanations(): Promise<TutorExplanationRecord[]> {
  if (!('indexedDB' in window)) return [];
  const database = await openMoReaderDatabase();
  try {
    const result = await requestResult(
      database.transaction(DATABASE_STORES.tutorExplanations, 'readonly').objectStore(DATABASE_STORES.tutorExplanations).getAll(),
      'No se pudieron recuperar las explicaciones del tutor.',
    );
    return Array.isArray(result) ? result.filter(validateTutorExplanation) : [];
  } finally {
    database.close();
  }
}

export async function saveTutorExplanation(record: TutorExplanationRecord): Promise<void> {
  const database = await openMoReaderDatabase();
  try {
    await requestResult(
      database.transaction(DATABASE_STORES.tutorExplanations, 'readwrite').objectStore(DATABASE_STORES.tutorExplanations).put(record, record.id),
      'No se pudo guardar la explicación del tutor.',
    );
  } finally {
    database.close();
  }
  markBackupDirty();
}

export async function deleteTutorExplanation(id: string): Promise<void> {
  const database = await openMoReaderDatabase();
  try {
    const tx = database.transaction([DATABASE_STORES.tutorExplanations, DATABASE_STORES.tutorAudio], 'readwrite');
    await Promise.all([
      requestResult(tx.objectStore(DATABASE_STORES.tutorExplanations).delete(id), 'No se pudo eliminar la explicación del tutor.'),
      requestResult(tx.objectStore(DATABASE_STORES.tutorAudio).delete(id), 'No se pudo eliminar el audio del tutor.'),
    ]);
  } finally {
    database.close();
  }
  markBackupDirty();
}

export async function toggleTutorExplanationFavorite(id: string): Promise<boolean> {
  const existing = await loadTutorExplanation(id);
  if (!existing) throw new Error('La explicación del tutor no existe.');
  const next = { ...existing, favorite: !existing.favorite };
  await saveTutorExplanation(next);
  return Boolean(next.favorite);
}

export async function loadTutorAudio(key: string): Promise<Blob | null> {
  if (!('indexedDB' in window)) return null;
  const database = await openMoReaderDatabase();
  try {
    const result = await requestResult(
      database.transaction(DATABASE_STORES.tutorAudio, 'readonly').objectStore(DATABASE_STORES.tutorAudio).get(key),
      'No se pudo recuperar el audio del tutor.',
    );
    const record = result as TutorAudioRecord | undefined;
    return record && record.version === 1 && record.audio instanceof Blob && record.audio.size > 0 ? record.audio : null;
  } finally {
    database.close();
  }
}

export async function loadTutorAudioRecord(key: string): Promise<TutorAudioRecord | null> {
  if (!('indexedDB' in window)) return null;
  const database = await openMoReaderDatabase();
  try {
    const result = await requestResult(
      database.transaction(DATABASE_STORES.tutorAudio, 'readonly').objectStore(DATABASE_STORES.tutorAudio).get(key),
      'No se pudo recuperar el registro de audio del tutor.',
    );
    return (result as TutorAudioRecord | undefined)?.version === 1 ? (result as TutorAudioRecord) : null;
  } finally {
    database.close();
  }
}

export async function saveTutorAudio(record: TutorAudioRecord): Promise<void> {
  const database = await openMoReaderDatabase();
  try {
    const tx = database.transaction([DATABASE_STORES.tutorAudio, DATABASE_STORES.tutorExplanations], 'readwrite');
    await requestResult(
      tx.objectStore(DATABASE_STORES.tutorAudio).put(record, record.key),
      'No se pudo guardar el audio del tutor.',
    );
    const explanation = await requestResult(
      tx.objectStore(DATABASE_STORES.tutorExplanations).get(record.key),
      'No se pudo actualizar la referencia de audio.',
    ) as TutorExplanationRecord | undefined;
    if (explanation && validateTutorExplanation(explanation)) {
      explanation.hasAudio = true;
      explanation.audioKey = record.key;
      await requestResult(
        tx.objectStore(DATABASE_STORES.tutorExplanations).put(explanation, explanation.id),
        'No se pudo actualizar la explicación con el audio.',
      );
    }
  } finally {
    database.close();
  }
  markBackupDirty();
}

export async function loadTutorAudioKeys(): Promise<Set<string>> {
  if (!('indexedDB' in window)) return new Set();
  const database = await openMoReaderDatabase();
  try {
    const keys = await requestResult(
      database.transaction(DATABASE_STORES.tutorAudio, 'readonly').objectStore(DATABASE_STORES.tutorAudio).getAllKeys(),
      'No se pudieron recuperar las claves de audio del tutor.',
    );
    return new Set(keys.filter((key): key is string => typeof key === 'string'));
  } finally {
    database.close();
  }
}

// Elimina las explicaciones del tutor (y sus audios) cuyo objetivo es `word`.
// Se usa al borrar una palabra permanentemente para no dejar datos huérfanos.
export async function deleteTutorExplanationsForWord(word: string): Promise<void> {
  const database = await openMoReaderDatabase();
  const target = word.trim();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction([DATABASE_STORES.tutorExplanations, DATABASE_STORES.tutorAudio], 'readwrite');
      const explanationStore = transaction.objectStore(DATABASE_STORES.tutorExplanations);
      const audioStore = transaction.objectStore(DATABASE_STORES.tutorAudio);
      const cursor = explanationStore.openCursor();
      cursor.onsuccess = () => {
        const entry = cursor.result;
        if (!entry) return;
        const record = entry.value as TutorExplanationRecord;
        if (record?.targetWord === target) {
          audioStore.delete(record.id);
          entry.delete();
        }
        entry.continue();
      };
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('No se pudieron eliminar las explicaciones del tutor.'));
      transaction.onabort = () => reject(transaction.error ?? new Error('La eliminación de explicaciones del tutor fue cancelada.'));
    });
    markBackupDirty();
  } finally {
    database.close();
  }
}
