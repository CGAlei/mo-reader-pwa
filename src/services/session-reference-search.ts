import { looksCharacterSegmented, segmentChineseWordTimingsWithJieba } from '../domain/chinese-segmentation';
import type { ParsedSession, ReaderSession } from '../domain/models';
import { mergeTranslations, parseSessionJson } from '../domain/session-parser';
import { countWordOccurrences, type SentenceUnit } from '../domain/sentence-units';
import {
  createSentenceReference,
  mergeSentenceReferences,
  type SentenceReference,
} from '../domain/word-references';
import { materializeLibraryFile } from './filesystem';
import {
  createSessionSentenceIndex,
  loadSessionSentenceIndex,
  saveSessionSentenceIndex,
  sessionSearchSignature,
} from './session-sentence-index';
import { loadSessionTranslation } from './session-translations-storage';
import { mergeReferences } from './word-references-storage';

export type ReferenceSearchPhase = 'indexing' | 'searching' | 'saving' | 'done';

export interface ReferenceSearchProgress {
  phase: ReferenceSearchPhase;
  done: number;
  total: number;
  sessionId?: string;
  sessionName?: string;
  references: number;
}

export interface ReferenceSearchError {
  sessionId: string;
  sessionName: string;
  message: string;
}

export interface SearchSessionsForWordOptions {
  word: string;
  sessions: readonly ReaderSession[];
  libraryId: string;
  signal?: AbortSignal;
  currentSessionId?: string;
  currentParsed?: ParsedSession | null;
  onProgress?: (progress: ReferenceSearchProgress) => void;
  onReferences?: (references: readonly SentenceReference[]) => void;
  /** 0 o negativo desactiva el aviso de seguridad. */
  safetyLimit?: number;
}

export interface ReferenceSearchResult {
  references: SentenceReference[];
  scannedSessions: number;
  totalSessions: number;
  cancelled: boolean;
  limitReached: boolean;
  errors: ReferenceSearchError[];
}

const DEFAULT_SAFETY_LIMIT = 5_000;

async function readJson(file: File, kind: string): Promise<unknown> {
  try {
    return JSON.parse(await file.text()) as unknown;
  } catch (reason) {
    throw new Error(`No se pudo leer ${kind} "${file.name}".`, { cause: reason });
  }
}

interface SessionSentencesResult {
  sentences: SentenceUnit[];
  cached: boolean;
  materializeMs: number;
  parseMs: number;
}

async function loadSentencesForSession(
  session: ReaderSession,
  currentSessionId: string | undefined,
  currentParsed: ParsedSession | null | undefined,
  signal: AbortSignal | undefined,
): Promise<SessionSentencesResult> {
  // Camino rápido: la caché se consulta ANTES de leer archivos. La firma de
  // archivo solo se usa al guardar, porque leerla exigiría materializar cada
  // transcript en cada búsqueda (muy lento en Android SAF).
  const cached = await loadSessionSentenceIndex(session.id);
  if (cached) return { sentences: cached.sentences, cached: true, materializeMs: 0, parseMs: 0 };

  if (signal?.aborted) throw new DOMException('Búsqueda cancelada.', 'AbortError');

  if (currentSessionId === session.id && currentParsed) {
    const startedAt = performance.now();
    const signature = session.transcript.file
      ? sessionSearchSignature(session.transcript.file, session.translation?.file)
      : 'in-memory';
    const index = createSessionSentenceIndex(session.id, signature, currentParsed.words, currentParsed.segments);
    const parseMs = performance.now() - startedAt;
    await saveSessionSentenceIndex(index);
    return { sentences: index.sentences, cached: false, materializeMs: 0, parseMs };
  }

  const materializeStartedAt = performance.now();
  const transcript = await materializeLibraryFile(session.transcript);
  const translation = session.translation ? await materializeLibraryFile(session.translation) : undefined;
  const materializeMs = performance.now() - materializeStartedAt;
  const signature = sessionSearchSignature(transcript.file, translation?.file);

  if (signal?.aborted) throw new DOMException('Búsqueda cancelada.', 'AbortError');

  const parseStartedAt = performance.now();
  const parsed = parseSessionJson(await readJson(transcript.file, 'la transcripción'));
  if (parsed.words.length === 0) throw new Error('La sesión no contiene timestamps válidos por palabra.');

  const words = looksCharacterSegmented(parsed.words)
    ? await segmentChineseWordTimingsWithJieba(parsed.words)
    : parsed.words;

  let segments = parsed.segments;
  if (translation?.file) {
    try {
      segments = mergeTranslations(segments, await readJson(translation.file, 'la traducción'));
    } catch (reason) {
      console.warn(`[Mo Reader] No se pudo leer la traducción de "${session.name}"; la búsqueda continúa sin ella.`, reason);
    }
  } else {
    try {
      const stored = await loadSessionTranslation(session.id);
      if (stored) segments = mergeTranslations(segments, stored);
    } catch (reason) {
      console.warn(`[Mo Reader] No se pudo leer la traducción guardada de "${session.name}"; la búsqueda continúa sin ella.`, reason);
    }
  }

  if (signal?.aborted) throw new DOMException('Búsqueda cancelada.', 'AbortError');

  const index = createSessionSentenceIndex(session.id, signature, words, segments);
  const parseMs = performance.now() - parseStartedAt;
  await saveSessionSentenceIndex(index);
  return { sentences: index.sentences, cached: false, materializeMs, parseMs };
}

function orderSessions(sessions: readonly ReaderSession[], currentSessionId?: string): ReaderSession[] {
  const ordered = [...sessions];
  if (!currentSessionId) return ordered;
  const index = ordered.findIndex((session) => session.id === currentSessionId);
  if (index > 0) {
    const [current] = ordered.splice(index, 1);
    ordered.unshift(current);
  }
  return ordered;
}

/**
 * Busca una palabra en todas las sesiones cargadas.
 *
 * - Prioriza la sesión abierta.
 * - Usa la caché de oraciones por sesión.
 * - Fusiona en el banco por lotes de una sesión.
 * - Guarda lo encontrado aunque se cancele.
 */
export async function searchSessionsForWord(options: SearchSessionsForWordOptions): Promise<ReferenceSearchResult> {
  const word = options.word.trim();
  const totalSessions = options.sessions.length;
  if (!word || totalSessions === 0) {
    options.onProgress?.({ phase: 'done', done: 0, total: totalSessions, references: 0 });
    return { references: [], scannedSessions: 0, totalSessions, cancelled: false, limitReached: false, errors: [] };
  }

  const safetyLimit = options.safetyLimit ?? DEFAULT_SAFETY_LIMIT;
  const ordered = orderSessions(options.sessions, options.currentSessionId);
  const found = new Map<string, SentenceReference>();
  const errors: ReferenceSearchError[] = [];
  const now = new Date().toISOString();
  const startedAt = performance.now();
  let done = 0;
  let cancelled = false;
  let limitReached = false;
  let cacheHits = 0;
  let cacheMisses = 0;
  let materializeMs = 0;
  let parseMs = 0;

  const flush = async (batch: Map<string, SentenceReference>): Promise<void> => {
    if (batch.size === 0) return;
    const merged = await mergeReferences([...batch.values()]);
    for (const reference of merged) found.set(reference.id, reference);
    options.onReferences?.(merged);
    batch.clear();
  };

  for (const session of ordered) {
    if (options.signal?.aborted) {
      cancelled = true;
      break;
    }

    options.onProgress?.({
      phase: 'indexing',
      done,
      total: totalSessions,
      sessionId: session.id,
      sessionName: session.name,
      references: found.size,
    });

    const batch = new Map<string, SentenceReference>();
    try {
      const outcome = await loadSentencesForSession(session, options.currentSessionId, options.currentParsed, options.signal);
      if (outcome.cached) cacheHits += 1;
      else cacheMisses += 1;
      materializeMs += outcome.materializeMs;
      parseMs += outcome.parseMs;
      for (const sentence of outcome.sentences) {
        if (options.signal?.aborted) {
          cancelled = true;
          break;
        }
        if (countWordOccurrences(sentence, word) === 0) continue;

        const reference = createSentenceReference({
          word,
          sentence,
          session: {
            sessionId: session.id,
            sessionName: session.name,
            libraryId: options.libraryId,
            folderPath: session.folderPath,
          },
          now,
        });
        const current = batch.get(reference.id) ?? found.get(reference.id);
        const merged = current ? mergeSentenceReferences(current, reference) : reference;
        batch.set(reference.id, merged);
        found.set(reference.id, merged);

        if (safetyLimit > 0 && found.size >= safetyLimit) {
          limitReached = true;
          break;
        }
      }
    } catch (reason) {
      if (reason instanceof DOMException && reason.name === 'AbortError') {
        cancelled = true;
      } else {
        errors.push({
          sessionId: session.id,
          sessionName: session.name,
          message: reason instanceof Error ? reason.message : 'No se pudo leer la sesión.',
        });
      }
    }

    await flush(batch);
    done += 1;

    options.onProgress?.({
      phase: cancelled ? 'saving' : 'searching',
      done,
      total: totalSessions,
      sessionId: session.id,
      sessionName: session.name,
      references: found.size,
    });

    if (cancelled || limitReached) break;
  }

  options.onProgress?.({ phase: 'done', done, total: totalSessions, references: found.size });
  console.info('[Mo Reader][references]', {
    word,
    sessions: totalSessions,
    cacheHits,
    cacheMisses,
    materializeMs: Math.round(materializeMs),
    parseMs: Math.round(parseMs),
    totalMs: Math.round(performance.now() - startedAt),
  });
  return {
    references: [...found.values()],
    scannedSessions: done,
    totalSessions,
    cancelled,
    limitReached,
    errors,
  };
}
