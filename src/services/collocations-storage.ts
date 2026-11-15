import { normalizeCollocationActivity, type CollocationActivity, type CollocationAudioRecord, type CollocationSet } from '../domain/collocation';
import { DATABASE_STORES, openMoReaderDatabase } from './database';
import { markBackupDirty } from './backup-status';

function requestResult<T>(request: IDBRequest<T>, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error(message));
  });
}

export async function loadCollocationSet(word: string): Promise<CollocationSet | null> {
  if (!('indexedDB' in window)) return null;
  const database = await openMoReaderDatabase();
  try {
    const result = await requestResult(database.transaction(DATABASE_STORES.collocations, 'readonly').objectStore(DATABASE_STORES.collocations).get(word.trim()), 'No se pudieron recuperar las combinaciones.');
    return (result as CollocationSet | undefined)?.version === 1 ? result as CollocationSet : null;
  } finally {
    database.close();
  }
}

export async function loadAllCollocationSets(): Promise<CollocationSet[]> {
  const database = await openMoReaderDatabase();
  try {
    const result = await requestResult(database.transaction(DATABASE_STORES.collocations, 'readonly').objectStore(DATABASE_STORES.collocations).getAll(), 'No se pudieron recuperar las combinaciones.');
    return (result as CollocationSet[]).filter((set) => set?.version === 1 && Array.isArray(set.items));
  } finally {
    database.close();
  }
}

export async function saveCollocationSet(set: CollocationSet): Promise<void> {
  const database = await openMoReaderDatabase();
  try {
    await requestResult(database.transaction(DATABASE_STORES.collocations, 'readwrite').objectStore(DATABASE_STORES.collocations).put(set, set.word.trim()), 'No se pudieron guardar las combinaciones.');
  } finally {
    database.close();
  }
  markBackupDirty();
}

export async function loadCollocationAudio(key: string): Promise<Blob | null> {
  const database = await openMoReaderDatabase();
  try {
    const result = await requestResult(database.transaction(DATABASE_STORES.collocationAudio, 'readonly').objectStore(DATABASE_STORES.collocationAudio).get(key), 'No se pudo recuperar el audio de la combinación.');
    const record = result as CollocationAudioRecord | undefined;
    return record && record.version === 1 && record.audio instanceof Blob && record.audio.size > 0 ? record.audio : null;
  } finally {
    database.close();
  }
}

export async function saveCollocationAudio(record: CollocationAudioRecord): Promise<void> {
  const database = await openMoReaderDatabase();
  try {
    await requestResult(database.transaction(DATABASE_STORES.collocationAudio, 'readwrite').objectStore(DATABASE_STORES.collocationAudio).put(record, record.key), 'No se pudo guardar el audio de la combinación.');
  } finally {
    database.close();
  }
  markBackupDirty();
}

export async function loadCollocationAudioKeys(): Promise<Set<string>> {
  const database = await openMoReaderDatabase();
  try {
    const keys = await requestResult(database.transaction(DATABASE_STORES.collocationAudio, 'readonly').objectStore(DATABASE_STORES.collocationAudio).getAllKeys(), 'No se pudieron recuperar los audios de combinaciones.');
    return new Set(keys.filter((key): key is string => typeof key === 'string'));
  } finally {
    database.close();
  }
}

export async function loadAllCollocationActivity(): Promise<CollocationActivity[]> {
  const database = await openMoReaderDatabase();
  try {
    const result = await requestResult(database.transaction(DATABASE_STORES.collocationActivity, 'readonly').objectStore(DATABASE_STORES.collocationActivity).getAll(), 'No se pudo recuperar la actividad de las combinaciones.');
    return (result as CollocationActivity[]).flatMap((item) => typeof item?.key === 'string' ? [normalizeCollocationActivity(item, item.key)] : []);
  } finally {
    database.close();
  }
}

export async function recordCollocationPlayed(key: string, occurredAt = new Date().toISOString()): Promise<CollocationActivity> {
  const database = await openMoReaderDatabase();
  try {
    const updated = await new Promise<CollocationActivity>((resolve, reject) => {
      const transaction = database.transaction(DATABASE_STORES.collocationActivity, 'readwrite');
      const store = transaction.objectStore(DATABASE_STORES.collocationActivity);
      const request = store.get(key);
      let next = normalizeCollocationActivity(null, key);
      request.onsuccess = () => {
        next = normalizeCollocationActivity(request.result as CollocationActivity | undefined, key);
        next = { ...next, playCount: next.playCount + 1, lastPlayedAt: occurredAt };
        store.put(next, key);
      };
      request.onerror = () => reject(request.error ?? new Error('No se pudo leer la actividad de la combinación.'));
      transaction.oncomplete = () => resolve(next);
      transaction.onerror = () => reject(transaction.error ?? new Error('No se pudo guardar la actividad de la combinación.'));
    });
    markBackupDirty();
    return updated;
  } finally {
    database.close();
  }
}

// Elimina el conjunto, los audios y la actividad de una palabra. Se usa al
// borrar una palabra permanentemente para no dejar datos huérfanos.
export async function deleteWordCollocations(word: string): Promise<void> {
  const database = await openMoReaderDatabase();
  const prefix = `${word.trim()}\u0000`;
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction([DATABASE_STORES.collocations, DATABASE_STORES.collocationAudio, DATABASE_STORES.collocationActivity], 'readwrite');
      transaction.objectStore(DATABASE_STORES.collocations).delete(word.trim());
      for (const storeName of [DATABASE_STORES.collocationAudio, DATABASE_STORES.collocationActivity]) {
        const cursor = transaction.objectStore(storeName).openCursor();
        cursor.onsuccess = () => {
          const entry = cursor.result;
          if (!entry) return;
          if (typeof entry.key === 'string' && entry.key.startsWith(prefix)) entry.delete();
          entry.continue();
        };
      }
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('No se pudieron eliminar las combinaciones.'));
      transaction.onabort = () => reject(transaction.error ?? new Error('La eliminación de combinaciones fue cancelada.'));
    });
    markBackupDirty();
  } finally {
    database.close();
  }
}