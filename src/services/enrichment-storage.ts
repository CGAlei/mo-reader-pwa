import type { ContextualExplanation } from '../domain/contextual-explanation';
import { contextualExplanationKey, type ContextualAudioRecord } from '../domain/contextual-audio';
import { emptyContextualActivity, normalizeContextualActivity, type ContextualExplanationActivity } from '../domain/contextual-library';
import type { WordInsight, WordInteractionEvent } from '../domain/enrichment';
import { DATABASE_STORES, openMoReaderDatabase } from './database';
import { markBackupDirty } from './backup-status';

export async function loadWordInsight(word: string): Promise<WordInsight | null> {
  if (!('indexedDB' in window)) return null;
  const database = await openMoReaderDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const request = database.transaction(DATABASE_STORES.wordInsights, 'readonly').objectStore(DATABASE_STORES.wordInsights).get(word.trim());
      request.onsuccess = () => {
        const result = request.result as WordInsight | undefined;
        resolve(result?.version === 2 ? result : null);
      };
      request.onerror = () => reject(request.error ?? new Error('No se pudo recuperar la ficha enriquecida.'));
    });
  } finally {
    database.close();
  }
}

export async function saveWordInsight(insight: WordInsight): Promise<void> {
  const database = await openMoReaderDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(DATABASE_STORES.wordInsights, 'readwrite');
      transaction.objectStore(DATABASE_STORES.wordInsights).put(insight, insight.word.trim());
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('No se pudo guardar la ficha enriquecida.'));
    });
  } finally {
    database.close();
  }
  markBackupDirty();
}

export async function recordWordEvent(event: WordInteractionEvent): Promise<void> {
  if (!('indexedDB' in window)) return;
  const database = await openMoReaderDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(DATABASE_STORES.wordEvents, 'readwrite');
      transaction.objectStore(DATABASE_STORES.wordEvents).put(event, event.id);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('No se pudo registrar la interacción.'));
    });
  } finally {
    database.close();
  }
  markBackupDirty();
}

export async function saveInsightAudio(word: string, audio: Blob): Promise<void> {
  const database = await openMoReaderDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(DATABASE_STORES.insightAudio, 'readwrite');
      transaction.objectStore(DATABASE_STORES.insightAudio).put(audio, word.trim());
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('No se pudo guardar el audio explicativo.'));
    });
  } finally {
    database.close();
  }
  markBackupDirty();
}

export async function loadInsightAudio(word: string): Promise<Blob | null> {
  const database = await openMoReaderDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const request = database.transaction(DATABASE_STORES.insightAudio, 'readonly').objectStore(DATABASE_STORES.insightAudio).get(word.trim());
      request.onsuccess = () => resolve((request.result as Blob | undefined) ?? null);
      request.onerror = () => reject(request.error ?? new Error('No se pudo recuperar el audio explicativo.'));
    });
  } finally {
    database.close();
  }
}

export async function saveContextualExplanation(explanation: ContextualExplanation): Promise<void> {
  const database = await openMoReaderDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(DATABASE_STORES.contextualExplanations, 'readwrite');
      transaction.objectStore(DATABASE_STORES.contextualExplanations).put(explanation, contextualExplanationKey(explanation.fragment, explanation.targetWord));
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('No se pudo guardar la explicación contextual.'));
    });
  } finally {
    database.close();
  }
  markBackupDirty();
}

export async function saveContextualAudio(record: ContextualAudioRecord): Promise<void> {
  const database = await openMoReaderDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(DATABASE_STORES.contextualAudio, 'readwrite');
      transaction.objectStore(DATABASE_STORES.contextualAudio).put(record, record.explanationKey);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('No se pudo guardar el audio contextual.'));
    });
  } finally {
    database.close();
  }
  markBackupDirty();
}

export async function loadContextualAudio(fragment: string, targetWord: string | null): Promise<ContextualAudioRecord | null> {
  const database = await openMoReaderDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const request = database.transaction(DATABASE_STORES.contextualAudio, 'readonly').objectStore(DATABASE_STORES.contextualAudio).get(contextualExplanationKey(fragment, targetWord));
      request.onsuccess = () => {
        const record = request.result as ContextualAudioRecord | undefined;
        resolve(record && [1, 2, 3].includes(record.version) && record.audio instanceof Blob ? record : null);
      };
      request.onerror = () => reject(request.error ?? new Error('No se pudo recuperar el audio contextual.'));
    });
  } finally {
    database.close();
  }
}

export async function loadAllContextualAudio(): Promise<ContextualAudioRecord[]> {
  const database = await openMoReaderDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const request = database.transaction(DATABASE_STORES.contextualAudio, 'readonly').objectStore(DATABASE_STORES.contextualAudio).getAll();
      request.onsuccess = () => resolve((request.result as ContextualAudioRecord[]).filter((record) => [1, 2, 3].includes(record?.version) && record.audio instanceof Blob));
      request.onerror = () => reject(request.error ?? new Error('No se pudieron recuperar los audios contextuales.'));
    });
  } finally {
    database.close();
  }
}

export async function loadAllContextualActivity(): Promise<ContextualExplanationActivity[]> {
  const database = await openMoReaderDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const request = database.transaction(DATABASE_STORES.contextualActivity, 'readonly').objectStore(DATABASE_STORES.contextualActivity).getAll();
      request.onsuccess = () => resolve((request.result as ContextualExplanationActivity[]).flatMap((item) => typeof item?.explanationKey === 'string' ? [normalizeContextualActivity(item, item.explanationKey)] : []));
      request.onerror = () => reject(request.error ?? new Error('No se pudo recuperar la actividad de las explicaciones.'));
    });
  } finally {
    database.close();
  }
}

export async function recordContextualActivity(explanation: ContextualExplanation, type: 'view' | 'audio-play', occurredAt = new Date().toISOString()): Promise<ContextualExplanationActivity> {
  const explanationKey = contextualExplanationKey(explanation.fragment, explanation.targetWord);
  const database = await openMoReaderDatabase();
  try {
    const updated = await new Promise<ContextualExplanationActivity>((resolve, reject) => {
      const transaction = database.transaction(DATABASE_STORES.contextualActivity, 'readwrite');
      const store = transaction.objectStore(DATABASE_STORES.contextualActivity);
      const request = store.get(explanationKey);
      let next = emptyContextualActivity(explanationKey);
      request.onsuccess = () => {
        next = normalizeContextualActivity(request.result as ContextualExplanationActivity | undefined, explanationKey);
        next = type === 'view'
          ? { ...next, viewCount: next.viewCount + 1, lastViewedAt: occurredAt }
          : { ...next, audioPlayCount: next.audioPlayCount + 1, lastPlayedAt: occurredAt };
        store.put(next, explanationKey);
      };
      request.onerror = () => reject(request.error ?? new Error('No se pudo leer la actividad de la explicación.'));
      transaction.oncomplete = () => resolve(next);
      transaction.onerror = () => reject(transaction.error ?? new Error('No se pudo guardar la actividad de la explicación.'));
    });
    markBackupDirty();
    return updated;
  } finally {
    database.close();
  }
}

export async function loadAllContextualExplanations(): Promise<ContextualExplanation[]> {
  const database = await openMoReaderDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const request = database.transaction(DATABASE_STORES.contextualExplanations, 'readonly').objectStore(DATABASE_STORES.contextualExplanations).getAll();
      request.onsuccess = () => resolve((request.result as ContextualExplanation[]).filter((item) => item?.version === 1));
      request.onerror = () => reject(request.error ?? new Error('No se pudieron recuperar las explicaciones contextuales.'));
    });
  } finally {
    database.close();
  }
}

export async function loadContextualExplanation(fragment: string, targetWord: string | null): Promise<ContextualExplanation | null> {
  const database = await openMoReaderDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const request = database.transaction(DATABASE_STORES.contextualExplanations, 'readonly').objectStore(DATABASE_STORES.contextualExplanations).get(contextualExplanationKey(fragment, targetWord));
      request.onsuccess = () => resolve((request.result as ContextualExplanation | undefined) ?? null);
      request.onerror = () => reject(request.error ?? new Error('No se pudo recuperar la explicación contextual.'));
    });
  } finally {
    database.close();
  }
}

export async function deleteContextualExplanation(explanation: ContextualExplanation): Promise<void> {
  const explanationKey = contextualExplanationKey(explanation.fragment, explanation.targetWord);
  const database = await openMoReaderDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction([
        DATABASE_STORES.contextualExplanations,
        DATABASE_STORES.contextualAudio,
        DATABASE_STORES.contextualActivity,
      ], 'readwrite');
      transaction.objectStore(DATABASE_STORES.contextualExplanations).delete(explanationKey);
      transaction.objectStore(DATABASE_STORES.contextualAudio).delete(explanationKey);
      transaction.objectStore(DATABASE_STORES.contextualActivity).delete(explanationKey);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('No se pudo eliminar la explicación contextual.'));
      transaction.onabort = () => reject(transaction.error ?? new Error('La eliminación de la explicación fue cancelada.'));
    });
  } finally {
    database.close();
  }
  markBackupDirty();
}
