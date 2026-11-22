import { isReferenceAudioRecord, type ReferenceAudioRecord } from '../domain/reference-audio';
import { markBackupDirty } from './backup-status';
import { DATABASE_STORES, openMoReaderDatabase } from './database';

function requestResult<T>(request: IDBRequest<T>, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error(message));
  });
}

export async function loadReferenceAudio(key: string): Promise<ReferenceAudioRecord | null> {
  const target = key.trim();
  if (!target || typeof indexedDB === 'undefined') return null;
  const database = await openMoReaderDatabase();
  try {
    const result = await requestResult(
      database.transaction(DATABASE_STORES.referenceAudio, 'readonly').objectStore(DATABASE_STORES.referenceAudio).get(target),
      'No se pudo recuperar el audio TTS de la oración.',
    );
    return isReferenceAudioRecord(result) ? result : null;
  } finally {
    database.close();
  }
}

export async function saveReferenceAudio(record: ReferenceAudioRecord): Promise<void> {
  if (!isReferenceAudioRecord(record)) throw new Error('El audio TTS está incompleto o es inválido.');
  if (typeof indexedDB === 'undefined') return;
  const database = await openMoReaderDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(DATABASE_STORES.referenceAudio, 'readwrite');
      transaction.objectStore(DATABASE_STORES.referenceAudio).put(record, record.key);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('No se pudo guardar el audio TTS.'));
      transaction.onabort = () => reject(transaction.error ?? new Error('El guardado del audio TTS fue cancelado.'));
    });
  } finally {
    database.close();
  }
  markBackupDirty();
}

export async function deleteReferenceAudio(key: string): Promise<void> {
  const target = key.trim();
  if (!target || typeof indexedDB === 'undefined') return;
  const database = await openMoReaderDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(DATABASE_STORES.referenceAudio, 'readwrite');
      transaction.objectStore(DATABASE_STORES.referenceAudio).delete(target);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('No se pudo borrar el audio TTS.'));
      transaction.onabort = () => reject(transaction.error ?? new Error('El borrado del audio TTS fue cancelado.'));
    });
  } finally {
    database.close();
  }
  markBackupDirty();
}

export async function listReferenceAudio(): Promise<ReferenceAudioRecord[]> {
  if (typeof indexedDB === 'undefined') return [];
  const database = await openMoReaderDatabase();
  try {
    const result = await requestResult(
      database.transaction(DATABASE_STORES.referenceAudio, 'readonly').objectStore(DATABASE_STORES.referenceAudio).getAll(),
      'No se pudieron recuperar los audios TTS.',
    );
    return (result as unknown[]).filter(isReferenceAudioRecord);
  } finally {
    database.close();
  }
}
