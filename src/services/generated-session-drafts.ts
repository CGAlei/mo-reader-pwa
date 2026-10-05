import { DATABASE_STORES, openMoReaderDatabase } from './database';
import type { ElevenLabsAlignment } from './elevenlabs';

const ACTIVE_DRAFT_KEY = 'active';

export type GeneratedSessionDraftStage = 'text-generated' | 'text-approved' | 'audio-persisted' | 'aligned' | 'writing-session';

export interface GeneratedSessionDraft {
  version: 1;
  prompt: string;
  requestedName: string;
  text: string;
  model: string;
  voiceId?: string;
  audio?: Blob;
  ttsAlignment?: ElevenLabsAlignment | null;
  stage?: GeneratedSessionDraftStage;
  updatedAt: string;
}

export async function loadGeneratedSessionDraft(): Promise<GeneratedSessionDraft | null> {
  if (!('indexedDB' in window)) return null;
  const database = await openMoReaderDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const request = database.transaction(DATABASE_STORES.generatedSessionDrafts, 'readonly').objectStore(DATABASE_STORES.generatedSessionDrafts).get(ACTIVE_DRAFT_KEY);
      request.onsuccess = () => resolve((request.result as GeneratedSessionDraft | undefined) ?? null);
      request.onerror = () => reject(request.error ?? new Error('No se pudo recuperar la sesión en preparación.'));
    });
  } finally {
    database.close();
  }
}

export async function saveGeneratedSessionDraft(draft: GeneratedSessionDraft): Promise<void> {
  if (!('indexedDB' in window)) throw new Error('Este navegador no permite guardar el borrador de forma segura. No se generará audio.');
  const database = await openMoReaderDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(DATABASE_STORES.generatedSessionDrafts, 'readwrite');
      transaction.objectStore(DATABASE_STORES.generatedSessionDrafts).put(draft, ACTIVE_DRAFT_KEY);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('No se pudo guardar la sesión en preparación.'));
    });
  } finally {
    database.close();
  }
}

export function assertGeneratedSessionDraftStored(draft: GeneratedSessionDraft, stored: GeneratedSessionDraft | null): asserts stored is GeneratedSessionDraft {
  if (!stored || stored.prompt !== draft.prompt || stored.requestedName !== draft.requestedName || stored.text !== draft.text) {
    throw new Error('IndexedDB no confirmó el borrador. El proceso se detuvo para proteger el contenido generado.');
  }
  if (draft.audio) {
    if (!(stored.audio instanceof Blob) || stored.audio.size !== draft.audio.size || stored.audio.size < 256) {
      throw new Error('IndexedDB no confirmó el MP3 completo. El proceso se detuvo antes del alineamiento.');
    }
    if (stored.voiceId !== draft.voiceId) throw new Error('IndexedDB guardó el audio sin identificar correctamente la voz. El proceso se detuvo.');
  }
}

export async function saveAndVerifyGeneratedSessionDraft(draft: GeneratedSessionDraft): Promise<GeneratedSessionDraft> {
  await saveGeneratedSessionDraft(draft);
  const stored = await loadGeneratedSessionDraft();
  assertGeneratedSessionDraftStored(draft, stored);
  return stored;
}

export async function clearGeneratedSessionDraft(): Promise<void> {
  if (!('indexedDB' in window)) return;
  const database = await openMoReaderDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(DATABASE_STORES.generatedSessionDrafts, 'readwrite');
      transaction.objectStore(DATABASE_STORES.generatedSessionDrafts).delete(ACTIVE_DRAFT_KEY);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('No se pudo limpiar la sesión en preparación.'));
    });
  } finally {
    database.close();
  }
}
