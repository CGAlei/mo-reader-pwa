import { DEFAULT_AI_SETTINGS, EMPTY_AI_SECRETS, type AiSecrets, type AiSettings } from '../domain/enrichment';
import { DATABASE_STORES, openMoReaderDatabase } from './database';
import { markBackupDirty } from './backup-status';
import { getTextModel } from '../domain/text-models';

const SETTINGS_KEY = 'mo-reader-pwa:ai-settings:v1';
const SECRETS_KEY = 'default';
let sessionSecrets: AiSecrets = { ...EMPTY_AI_SECRETS };
const AZURE_SPEED_OPTIONS = [0.8, 0.9, 1, 1.2] as const;

interface LegacyAiSettings extends Partial<Omit<AiSettings, 'version'>> {
  version?: number;
  openRouterModel?: string;
  openRouterFallbackModel?: string;
}

function normalizeAzureSpeed(value: unknown): number {
  const speed = typeof value === 'number' && Number.isFinite(value) ? value : DEFAULT_AI_SETTINGS.azureSpeed;
  return AZURE_SPEED_OPTIONS.reduce((closest, option) => Math.abs(option - speed) < Math.abs(closest - speed) ? option : closest);
}

function normalizeRatio(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : fallback;
}

function normalizeElevenLabsModel(value: unknown): AiSettings['elevenLabsModel'] {
  return value === 'eleven_v3' || value === 'eleven_v4' ? value : DEFAULT_AI_SETTINGS.elevenLabsModel;
}

function normalizeElevenLabsProfile(value: unknown): AiSettings['elevenLabsProfile'] {
  if (value === 'teacher' || value === 'neutral' || value === 'natural') return value;
  // The former expressive preset used theatrical text tags. Preserve the
  // user's intent while moving it to the tag-free natural-human preset.
  if (value === 'expressive') return 'natural';
  return DEFAULT_AI_SETTINGS.elevenLabsProfile;
}

function normalizeModel(value: unknown, fallback: string, allowEmpty = false): string {
  if (allowEmpty && value === '') return '';
  return typeof value === 'string' && getTextModel(value) ? value : fallback;
}

export function normalizeAiSettings(input: unknown): AiSettings {
  if (!input || typeof input !== 'object') return { ...DEFAULT_AI_SETTINGS };
  const stored = input as LegacyAiSettings;
  if (stored.version === 2 || stored.version === 3) {
    return {
      ...DEFAULT_AI_SETTINGS,
      ...stored,
      version: 3,
      openRouterWordModel: normalizeModel(stored.openRouterWordModel, DEFAULT_AI_SETTINGS.openRouterWordModel),
      openRouterWordFallbackModel: normalizeModel(stored.openRouterWordFallbackModel, DEFAULT_AI_SETTINGS.openRouterWordFallbackModel, true),
      openRouterContextModel: normalizeModel(stored.openRouterContextModel, DEFAULT_AI_SETTINGS.openRouterContextModel),
      openRouterContextFallbackModel: normalizeModel(stored.openRouterContextFallbackModel, DEFAULT_AI_SETTINGS.openRouterContextFallbackModel, true),
      elevenLabsModel: normalizeElevenLabsModel(stored.elevenLabsModel),
      elevenLabsProfile: normalizeElevenLabsProfile(stored.elevenLabsProfile),
      elevenLabsStability: normalizeRatio(stored.elevenLabsStability, DEFAULT_AI_SETTINGS.elevenLabsStability),
      elevenLabsSimilarity: normalizeRatio(stored.elevenLabsSimilarity, DEFAULT_AI_SETTINGS.elevenLabsSimilarity),
      azureSpeed: normalizeAzureSpeed(stored.azureSpeed),
    };
  }

  const previousPrimary = typeof stored.openRouterModel === 'string' && stored.openRouterModel ? stored.openRouterModel : DEFAULT_AI_SETTINGS.openRouterContextModel;
  const previousFallback = typeof stored.openRouterFallbackModel === 'string' ? stored.openRouterFallbackModel : DEFAULT_AI_SETTINGS.openRouterContextFallbackModel;
  return {
    ...DEFAULT_AI_SETTINGS,
    ...stored,
    version: 3,
    openRouterWordModel: normalizeModel(previousFallback, DEFAULT_AI_SETTINGS.openRouterWordModel),
    openRouterWordFallbackModel: normalizeModel(previousPrimary, DEFAULT_AI_SETTINGS.openRouterWordFallbackModel, true),
    openRouterContextModel: normalizeModel(previousPrimary, DEFAULT_AI_SETTINGS.openRouterContextModel),
    openRouterContextFallbackModel: normalizeModel(previousFallback, DEFAULT_AI_SETTINGS.openRouterContextFallbackModel, true),
    azureSpeed: normalizeAzureSpeed(stored.azureSpeed),
  };
}

export function loadAiSettings(): AiSettings {
  try {
    return normalizeAiSettings(JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}'));
  } catch {
    return { ...DEFAULT_AI_SETTINGS };
  }
}

export function saveAiSettings(settings: AiSettings): void {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(normalizeAiSettings(settings)));
  markBackupDirty();
}

export async function loadAiSecrets(storage: AiSettings['credentialStorage']): Promise<AiSecrets> {
  if (storage === 'session' || !('indexedDB' in window)) return { ...sessionSecrets };
  const database = await openMoReaderDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const request = database.transaction(DATABASE_STORES.aiSecrets, 'readonly').objectStore(DATABASE_STORES.aiSecrets).get(SECRETS_KEY);
      request.onsuccess = () => resolve({ ...EMPTY_AI_SECRETS, ...(request.result as Partial<AiSecrets> | undefined) });
      request.onerror = () => reject(request.error ?? new Error('No se pudieron recuperar las credenciales.'));
    });
  } finally {
    database.close();
  }
}

const SECRETS_SAVED_AT_KEY = 'ai-secrets-saved-at';

export async function saveAiSecrets(secrets: AiSecrets, storage: AiSettings['credentialStorage']): Promise<void> {
  sessionSecrets = { ...secrets };
  if (!('indexedDB' in window)) return;
  const database = await openMoReaderDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction([DATABASE_STORES.aiSecrets, DATABASE_STORES.appMeta], 'readwrite');
      const store = transaction.objectStore(DATABASE_STORES.aiSecrets);
      const meta = transaction.objectStore(DATABASE_STORES.appMeta);
      const empty = !secrets.openRouterApiKey.trim() && !secrets.azureSpeechApiKey.trim() && !secrets.elevenLabsApiKey.trim();
      if (storage === 'session' || empty) {
        store.delete(SECRETS_KEY);
        meta.delete(SECRETS_SAVED_AT_KEY);
      } else {
        store.put(secrets, SECRETS_KEY);
        meta.put(new Date().toISOString(), SECRETS_SAVED_AT_KEY);
      }
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('No se pudieron guardar las credenciales.'));
    });
  } finally {
    database.close();
  }
}

/**
 * Guarda solo los campos que llegaron con contenido. Un campo vacío conserva
 * la clave que ya estaba almacenada, así un guardado accidental no puede
 * borrar credenciales existentes. Para borrar todo hay una acción explícita.
 */
export async function mergeAiSecrets(secrets: AiSecrets, storage: AiSettings['credentialStorage']): Promise<AiSecrets> {
  const current = await loadAiSecrets(storage).catch(() => ({ ...EMPTY_AI_SECRETS }));
  const merged: AiSecrets = {
    openRouterApiKey: secrets.openRouterApiKey.trim() || current.openRouterApiKey,
    azureSpeechApiKey: secrets.azureSpeechApiKey.trim() || current.azureSpeechApiKey,
    elevenLabsApiKey: secrets.elevenLabsApiKey.trim() || current.elevenLabsApiKey,
  };
  await saveAiSecrets(merged, storage);
  return merged;
}

export async function clearAiSecrets(): Promise<void> {
  sessionSecrets = { ...EMPTY_AI_SECRETS };
  if (!('indexedDB' in window)) return;
  const database = await openMoReaderDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction([DATABASE_STORES.aiSecrets, DATABASE_STORES.appMeta], 'readwrite');
      transaction.objectStore(DATABASE_STORES.aiSecrets).delete(SECRETS_KEY);
      transaction.objectStore(DATABASE_STORES.appMeta).delete(SECRETS_SAVED_AT_KEY);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('No se pudieron borrar las credenciales.'));
    });
  } finally {
    database.close();
  }
}

export async function loadAiSecretsSavedAt(): Promise<string | null> {
  if (!('indexedDB' in window)) return null;
  const database = await openMoReaderDatabase();
  try {
    const value = await new Promise<unknown>((resolve, reject) => {
      const request = database.transaction(DATABASE_STORES.appMeta, 'readonly').objectStore(DATABASE_STORES.appMeta).get(SECRETS_SAVED_AT_KEY);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('No se pudo leer el estado de las credenciales.'));
    });
    return typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : null;
  } finally {
    database.close();
  }
}
