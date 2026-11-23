import type { AiSettings } from '../domain/enrichment';
import type { SubtitleSegment } from '../domain/models';
import { isRecord, nonEmptyString } from '../domain/guards';
import { timedFetch } from './request-safety';
import { nonReasoningCompletion } from './openrouter-request';
import { assertTranslationsClean, hasTranslatableContent, isCleanTranslation, seedTranslations, type TranslationSeedSegment } from '../domain/subtitle-integrity';
import { DATABASE_STORES, openMoReaderDatabase } from './database';

const API_BASE = 'https://openrouter.ai/api/v1';

/** Error que no debe reintentarse con otro modelo ni con lotes menores. */
class FatalTranslationError extends Error {}

export interface SessionTranslationResult {
  language: 'es';
  segments: Array<Pick<SubtitleSegment, 'start' | 'end' | 'text'> & { translation: string }>;
  model: string;
}

/** La traducción no debe contener caracteres chinos: se reintenta corrigiéndola. */
class ChineseTextError extends Error {}

/** Presupuesto de tokens proporcional al lote para evitar JSON truncado. */
export function batchTokenBudget(batchLength: number): number {
  return Math.min(4000, Math.max(1200, 900 + 180 * Math.max(1, batchLength)));
}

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

function normalizedSource(text: string): string {
  return text.trim().replace(/[。！？.!?，、；：,;:]+$/u, '').trim();
}

/**
 * Reutiliza un trabajo guardado aunque la segmentación haya cambiado por una
 * corrección de puntuación. Solo acepta coincidencias por tiempo y texto (o
 * prefijo/sufijo de puntuación), para no aplicar una traducción a otra frase.
 */
export function seedFromSavedJob<T extends { start: number; text: string; translation: string }>(
  base: readonly T[],
  saved: readonly TranslationSeedSegment[] | null | undefined,
  tolerance = 0.1,
): T[] {
  if (!saved?.length) return base.map((segment) => ({ ...segment, translation: '' }));
  return base.map((segment) => {
    const match = saved.find((candidate) => {
      if (Math.abs(candidate.start - segment.start) >= tolerance) return false;
      const candidateText = candidate.text.trim();
      const segmentText = segment.text.trim();
      return candidateText === segmentText
        || normalizedSource(candidateText) === normalizedSource(segmentText)
        || segmentText.startsWith(candidateText)
        || candidateText.startsWith(segmentText);
    });
    return {
      ...segment,
      translation: match && isCleanTranslation(match.translation, segment.text) ? match.translation : '',
    };
  });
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
  seed?: SessionTranslationResult | null,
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
  const base = segments.map((segment) => ({ start: segment.start, end: segment.end, text: segment.text, translation: '' }));
  const output = saved
    // Aprovecha el trabajo previo aunque la firma haya cambiado por una
    // corrección de segmentación; las líneas no coincidentes se retraducen.
    ? seedFromSavedJob(base, saved.segments)
    : seedTranslations(base, seed?.segments ?? null);
  const batchSize = 12;
  const offsets = Array.from({ length: Math.ceil(segments.length / batchSize) }, (_, index) => index * batchSize)
    .filter((offset) => output.slice(offset, offset + batchSize).some((segment) => !segment.translation));
  let cursor = 0;
  let completed = output.filter((segment) => segment.translation).length;
  let saveQueue = Promise.resolve();
  onProgress?.(completed, segments.length);
  const failureDetails: string[] = [];

  const requestTranslation = async (batch: readonly (typeof output)[number][], model: string, repair = false): Promise<string[]> => {
    const translatableIndexes = batch.flatMap((segment, index) => hasTranslatableContent(segment.text) ? [index] : []);
    if (translatableIndexes.length === 0) return batch.map((segment) => segment.text);
    const lines = translatableIndexes.map((index) => `ID ${index}: ${batch[index].text}`).join('\n');
    const response = await timedFetch(`${API_BASE}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey.trim()}`, 'Content-Type': 'application/json', 'X-Title': 'Mo Reader' },
      body: JSON.stringify({ model, messages: [
        {
          role: 'system',
          content: [
            'Eres traductor profesional de chino mandarín a español neutro para subtítulos de karaoke.',
            'Devuelve únicamente JSON con el formato {"translations":{"ID 0":"..."}}.',
            'Traduce cada línea completa, de forma natural y breve: es un subtítulo, no una explicación.',
            'No añadas glosas ni notas; si un término no tiene equivalente directo, resuélvelo en una o dos palabras en español.',
            'No escribas caracteres chinos salvo que sea imprescindible.',
            repair ? 'La respuesta anterior no era una traducción en español o dejó texto sin traducir. Reescribe TODAS las líneas en español, breves y completas.' : '',
          ].filter(Boolean).join(' '),
        },
        { role: 'user', content: `Líneas a traducir:\n${lines}` },
      ], temperature: 0.1, ...nonReasoningCompletion(batchTokenBudget(batch.length)) }),
    }, { signal });
    if (response.status === 401) throw new FatalTranslationError('OpenRouter rechazó la API key (401). Revisa o vuelve a guardar la clave en Ajustes de IA y prueba la conexión.');
    if (response.status === 402) throw new FatalTranslationError('OpenRouter no tiene saldo disponible para esta clave (402).');
    if (response.status === 429) throw new Error(`${model}: límite de peticiones (429).`);
    if (!response.ok) throw new Error(`${model}: HTTP ${response.status}.`);
    const payload = await response.json() as unknown;
    if (!isRecord(payload) || !Array.isArray(payload.choices) || !isRecord(payload.choices[0])) throw new Error(`${model}: respuesta sin choices.`);
    const choice = payload.choices[0];
    if (nonEmptyString(choice.finish_reason) === 'length') throw new Error(`${model}: respuesta truncada por límite de tokens.`);
    const content = isRecord(choice.message) ? nonEmptyString(choice.message.content) : null;
    if (!content) throw new Error(`${model}: respuesta vacía.`);
    let parsed: unknown;
    try { parsed = JSON.parse(content.replace(/```json|```/gi, '').trim()); } catch { throw new Error(`${model}: JSON inválido.`); }
    const translations = isRecord(parsed) && isRecord(parsed.translations) ? parsed.translations : null;
    if (!translations) throw new Error(`${model}: falta el objeto "translations".`);
    const values = batch.map((segment, index) => hasTranslatableContent(segment.text)
      ? nonEmptyString(translations[`ID ${index}`]) ?? ''
      : segment.text);
    if (values.some((value, index) => hasTranslatableContent(batch[index].text) && !value)) throw new Error(`${model}: faltan líneas traducidas.`);
    const dirty = values.flatMap((value, index) => hasTranslatableContent(batch[index].text) && !isCleanTranslation(value, batch[index].text) ? [index + 1] : []);
    if (dirty.length) throw new ChineseTextError(`${model}: líneas sin traducir o idénticas al original (${dirty.join(', ')}).`);
    return values;
  };

  const translateRange = async (start: number, end: number): Promise<void> => {
    if (signal?.aborted) throw new DOMException('Traducción cancelada.', 'AbortError');
    const batch = output.slice(start, end);
    if (!batch.some((segment) => !segment.translation)) return;
    let lastError: Error | null = null;
    for (const model of models) {
      for (const repair of [false, true, true]) {
        try {
          const values = await requestTranslation(batch, model, repair);
          values.forEach((value, index) => { output[start + index].translation = value; });
          completed += batch.length;
          if (jobKey) {
            const snapshot: TranslationJob = { version: 1, key: jobKey, signature, segments: output.map((segment) => ({ ...segment })), updatedAt: new Date().toISOString() };
            saveQueue = saveQueue.then(() => writeJob(snapshot));
            await saveQueue;
          }
          onProgress?.(Math.min(completed, segments.length), segments.length);
          return;
        } catch (reason) {
          if (signal?.aborted) throw reason;
          if (reason instanceof FatalTranslationError) throw reason;
          lastError = reason instanceof Error ? reason : new Error(String(reason));
          if (failureDetails.length < 12) failureDetails.push(lastError.message);
          // Solo merece la pena repetir con el mismo modelo si el problema es
          // que dejó hanzi en el texto; otros fallos pasan al modelo siguiente.
          if (!(reason instanceof ChineseTextError)) break;
        }
      }
    }
    // Un lote grande puede truncarse o exceder el contexto: se parte por la mitad
    // y se reintenta, hasta llegar a una sola línea.
    if (end - start > 1) {
      const middle = start + Math.ceil((end - start) / 2);
      await translateRange(start, middle);
      await translateRange(middle, end);
      return;
    }
    throw new Error(`No se pudo traducir el lote ${start + 1}-${end}${lastError ? `: ${lastError.message}` : '.'}`);
  };

  const workers = Array.from({ length: Math.min(3, offsets.length) }, async () => {
    while (cursor < offsets.length) {
      const offset = offsets[cursor++];
      await translateRange(offset, Math.min(offset + batchSize, segments.length));
    }
  });
  await Promise.all(workers);
  await saveQueue;
  if (output.some((segment) => !segment.translation)) throw new Error('La traducción quedó incompleta; no se guardó el archivo.');
  assertTranslationsClean(output.map((segment) => segment.translation));
  return { language: 'es', segments: output, model: models[0] };
}
