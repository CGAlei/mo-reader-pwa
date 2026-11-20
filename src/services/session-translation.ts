import type { AiSettings } from '../domain/enrichment';
import type { SubtitleSegment } from '../domain/models';
import { isRecord, nonEmptyString } from '../domain/guards';
import { timedFetch } from './request-safety';
import { nonReasoningCompletion } from './openrouter-request';
import { DATABASE_STORES, openMoReaderDatabase } from './database';

const API_BASE = 'https://openrouter.ai/api/v1';

export interface SessionTranslationResult {
  language: 'es';
  segments: Array<Pick<SubtitleSegment, 'start' | 'end' | 'text'> & { translation: string }>;
  model: string;
}

function hasChinese(value: string): boolean { return /[\u3400-\u9fff]/.test(value); }

interface TranslationJob {
  version: 1;
  key: string;
  signature: string;
  segments: SessionTranslationResult['segments'];
  updatedAt: string;
}

function segmentSignature(segments: readonly SubtitleSegment[]): string {
  return segments.map((segment) => `${segment.start}:${segment.end}:${segment.text}`).join('\n');
}

async function readJob(key: string): Promise<TranslationJob | null> {
  const database = await openMoReaderDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const request = database.transaction(DATABASE_STORES.sessionTranslationJobs, 'readonly').objectStore(DATABASE_STORES.sessionTranslationJobs).get(key);
      request.onsuccess = () => resolve((request.result as TranslationJob | undefined) ?? null);
      request.onerror = () => reject(request.error);
    });
  } finally { database.close(); }
}

export async function getSessionTranslationJobProgress(key: string): Promise<{ completed: number; total: number } | null> {
  const job = await readJob(key);
  if (!job) return null;
  return { completed: job.segments.filter((segment) => segment.translation).length, total: job.segments.length };
}

async function writeJob(job: TranslationJob): Promise<void> {
  const database = await openMoReaderDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(DATABASE_STORES.sessionTranslationJobs, 'readwrite');
      transaction.objectStore(DATABASE_STORES.sessionTranslationJobs).put(job, job.key);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
  } finally { database.close(); }
}

export async function clearSessionTranslationJob(key: string): Promise<void> {
  const database = await openMoReaderDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(DATABASE_STORES.sessionTranslationJobs, 'readwrite');
      transaction.objectStore(DATABASE_STORES.sessionTranslationJobs).delete(key);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
  } finally { database.close(); }
}

export async function translateSessionSegments(
  segments: readonly SubtitleSegment[],
  settings: AiSettings,
  apiKey: string,
  onProgress?: (completed: number, total: number) => void,
  jobKey?: string,
  signal?: AbortSignal,
): Promise<SessionTranslationResult> {
  if (!apiKey.trim()) throw new Error('Configura primero la API key de OpenRouter.');
  const models = [...new Set([
    settings.openRouterContextModel,
    settings.openRouterContextFallbackModel,
    settings.openRouterWordModel,
    settings.openRouterWordFallbackModel,
  ].map((model) => model.trim()).filter(Boolean))];
  if (!models.length) throw new Error('Configura primero un modelo de traducción.');
  const signature = segmentSignature(segments);
  const saved = jobKey ? await readJob(jobKey) : null;
  const output = saved?.signature === signature
    ? saved.segments.map((segment) => ({ ...segment }))
    : segments.map((segment) => ({ start: segment.start, end: segment.end, text: segment.text, translation: '' }));
  const batchSize = 12;
  const offsets = Array.from({ length: Math.ceil(segments.length / batchSize) }, (_, index) => index * batchSize)
    .filter((offset) => output.slice(offset, offset + batchSize).some((segment) => !segment.translation));
  let cursor = 0;
  let completed = output.filter((segment) => segment.translation).length;
  let saveQueue = Promise.resolve();
  onProgress?.(completed, segments.length);
  const translateBatch = async (offset: number): Promise<void> => {
    if (signal?.aborted) throw new DOMException('Traducción cancelada.', 'AbortError');
    const batch = segments.slice(offset, offset + batchSize);
    const lines = batch.map((segment, index) => `ID ${index}: ${segment.text}`).join('\n');
    let translated = false;
    let fatalError: Error | null = null;
    for (const model of models) {
      try {
        const response = await timedFetch(`${API_BASE}/chat/completions`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${apiKey.trim()}`, 'Content-Type': 'application/json', 'X-Title': 'Mo Reader' },
          body: JSON.stringify({ model, messages: [
            { role: 'system', content: 'Eres traductor profesional de chino mandarín a español neutro. Devuelve únicamente JSON con el formato {"translations":{"ID 0":"..."}}. Traduce cada línea completa y no conserves chino salvo nombres propios.' },
            { role: 'user', content: `Líneas a traducir:\n${lines}` },
          ], temperature: 0.1, ...nonReasoningCompletion(1800) }), signal,
        });
        if (response.status === 401) { fatalError = new Error('OpenRouter rechazó la API key (401). Revisa o vuelve a guardar la clave en Ajustes de IA y prueba la conexión.'); break; }
        if (response.status === 402) { fatalError = new Error('OpenRouter no tiene saldo disponible para esta clave (402).'); break; }
        if (response.status === 429) continue;
        if (!response.ok) continue;
        const payload = await response.json() as unknown;
        const content = isRecord(payload) && Array.isArray(payload.choices) && isRecord(payload.choices[0]) && isRecord(payload.choices[0].message)
          ? nonEmptyString(payload.choices[0].message.content) : null;
        if (!content) continue;
        let parsed: unknown;
        try { parsed = JSON.parse(content.replace(/```json|```/gi, '').trim()); } catch { continue; }
        const translations = isRecord(parsed) && isRecord(parsed.translations) ? parsed.translations : null;
        if (!translations) continue;
        const values = batch.map((_segment, index) => nonEmptyString(translations[`ID ${index}`]) ?? '');
        if (values.some((value) => !value || hasChinese(value))) continue;
        values.forEach((value, index) => { output[offset + index].translation = value; });
        translated = true;
        break;
      } catch (reason) {
        if (signal?.aborted) throw reason;
        /* prueba el siguiente modelo configurado */
      }
    }
    if (fatalError) throw fatalError;
    if (!translated) throw new Error(`No se pudo traducir el lote ${offset + 1}-${offset + batch.length}.`);
    completed += batch.length;
    if (jobKey) {
      const snapshot: TranslationJob = { version: 1, key: jobKey, signature, segments: output.map((segment) => ({ ...segment })), updatedAt: new Date().toISOString() };
      saveQueue = saveQueue.then(() => writeJob(snapshot));
      await saveQueue;
    }
    onProgress?.(Math.min(completed, segments.length), segments.length);
  };
  const workers = Array.from({ length: Math.min(3, offsets.length) }, async () => {
    while (cursor < offsets.length) {
      const offset = offsets[cursor++];
      await translateBatch(offset);
    }
  });
  await Promise.all(workers);
  await saveQueue;
  if (output.some((segment) => !segment.translation)) throw new Error('La traducción quedó incompleta; no se guardó el archivo.');
  return { language: 'es', segments: output, model: models[0] };
}
