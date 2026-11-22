import { isRecord, nonEmptyString } from './guards';
import { isReferenceAudioProvider, type ReferenceAudioProvider } from './reference-audio';
import { countWordOccurrences, type SentenceUnit } from './sentence-units';
import { stableHash } from './stable-hash';

export const SENTENCE_REFERENCE_VERSION = 1;

export interface SentenceSource {
  sessionId: string;
  sessionName: string;
  libraryId: string;
  folderPath: string;
  start: number;
  end: number;
  /** Inicio recortado con margen para reproducir solo la oración. */
  audioStart?: number;
  /** Fin recortado con margen para reproducir solo la oración. */
  audioEnd?: number;
  lastSeenAt: string;
}

export type SentenceAudio =
  | { kind: 'session' }
  | {
      kind: 'tts';
      key: string;
      provider: ReferenceAudioProvider;
      voice: string;
      model: string;
      mimeType: string;
      bytes: number;
      durationSeconds: number;
      sha256: string;
      generatedAt: string;
    };

export interface SentenceReference {
  version: 1;
  id: string;
  text: string;
  normalizedText: string;
  translation?: string;
  words: string[];
  occurrences: Record<string, number>;
  sources: SentenceSource[];
  audio: SentenceAudio;
  createdAt: string;
  updatedAt: string;
}

export interface CreateSentenceReferenceInput {
  word: string;
  sentence: SentenceUnit;
  session: Omit<SentenceSource, 'start' | 'end' | 'lastSeenAt'>;
  now?: string;
}

export function sentenceReferenceId(normalizedText: string): string {
  return stableHash(normalizedText.trim());
}

export function createSentenceReference(input: CreateSentenceReferenceInput): SentenceReference {
  const word = input.word.trim();
  const now = input.now ?? new Date().toISOString();
  const occurrences = countWordOccurrences(input.sentence, word);
  return {
    version: SENTENCE_REFERENCE_VERSION,
    id: sentenceReferenceId(input.sentence.normalizedText),
    text: input.sentence.text,
    normalizedText: input.sentence.normalizedText,
    translation: input.sentence.translation?.trim() || undefined,
    words: [word],
    occurrences: { [word]: Math.max(1, occurrences) },
    sources: [{
      ...input.session,
      start: input.sentence.start,
      end: input.sentence.end,
      audioStart: input.sentence.audioStart,
      audioEnd: input.sentence.audioEnd,
      lastSeenAt: now,
    }],
    audio: { kind: 'session' },
    createdAt: now,
    updatedAt: now,
  };
}

function sourceKey(source: SentenceSource): string {
  // Una misma oración puede aparecer varias veces en la misma sesión. Para el
  // usuario sigue siendo una sola fuente; nos quedamos con la aparición más
  // reciente.
  return source.sessionId;
}

function mergeSources(left: readonly SentenceSource[], right: readonly SentenceSource[]): SentenceSource[] {
  const merged = new Map<string, SentenceSource>();
  for (const source of [...left, ...right]) {
    const key = sourceKey(source);
    const current = merged.get(key);
    if (!current || source.lastSeenAt >= current.lastSeenAt) merged.set(key, source);
  }
  return [...merged.values()].sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt));
}

function mergeAudio(left: SentenceAudio, right: SentenceAudio): SentenceAudio {
  if (left.kind === 'tts' && right.kind === 'tts') {
    return right.generatedAt >= left.generatedAt ? right : left;
  }
  if (left.kind === 'tts') return left;
  if (right.kind === 'tts') return right;
  return { kind: 'session' };
}

function mergeWords(left: readonly string[], right: readonly string[]): string[] {
  return [...new Set([...left, ...right].map((word) => word.trim()).filter(Boolean))];
}

function mergeOccurrences(
  left: Readonly<Record<string, number>>,
  right: Readonly<Record<string, number>>,
  words: readonly string[],
): Record<string, number> {
  const merged: Record<string, number> = {};
  for (const word of words) {
    merged[word] = Math.max(Math.floor(left[word] ?? 0), Math.floor(right[word] ?? 0));
  }
  return merged;
}

function newerTranslation(left: SentenceReference, right: SentenceReference): string | undefined {
  const leftText = left.translation?.trim();
  const rightText = right.translation?.trim();
  if (!leftText) return rightText || undefined;
  if (!rightText) return leftText;
  return right.updatedAt >= left.updatedAt ? rightText : leftText;
}

export function mergeSentenceReferences(left: SentenceReference, right: SentenceReference): SentenceReference {
  const words = mergeWords(left.words, right.words);
  return {
    version: SENTENCE_REFERENCE_VERSION,
    id: left.id,
    text: left.text || right.text,
    normalizedText: left.normalizedText || right.normalizedText,
    translation: newerTranslation(left, right),
    words,
    occurrences: mergeOccurrences(left.occurrences, right.occurrences, words),
    sources: mergeSources(left.sources, right.sources),
    audio: mergeAudio(left.audio, right.audio),
    createdAt: left.createdAt <= right.createdAt ? left.createdAt : right.createdAt,
    updatedAt: left.updatedAt >= right.updatedAt ? left.updatedAt : right.updatedAt,
  };
}

export function mergeReferenceLists(
  left: readonly SentenceReference[],
  right: readonly SentenceReference[],
): SentenceReference[] {
  const merged = new Map<string, SentenceReference>();
  for (const reference of [...left, ...right]) {
    const current = merged.get(reference.id);
    merged.set(reference.id, current ? mergeSentenceReferences(current, reference) : reference);
  }
  return [...merged.values()];
}

export function removeWordFromReference(reference: SentenceReference, word: string): SentenceReference | null {
  const target = word.trim();
  const words = reference.words.filter((item) => item !== target);
  if (words.length === 0) return null;
  const occurrences = { ...reference.occurrences };
  delete occurrences[target];
  return {
    ...reference,
    words,
    occurrences,
    updatedAt: new Date().toISOString(),
  };
}

export function isTtsAudio(audio: SentenceAudio): audio is Extract<SentenceAudio, { kind: 'tts' }> {
  return audio.kind === 'tts';
}

export function referenceSessionIds(reference: SentenceReference): string[] {
  return [...new Set(reference.sources.map((source) => source.sessionId))];
}

function isSentenceSource(value: unknown): value is SentenceSource {
  return isRecord(value)
    && Boolean(nonEmptyString(value.sessionId))
    && Boolean(nonEmptyString(value.sessionName))
    && Boolean(nonEmptyString(value.libraryId))
    && Boolean(nonEmptyString(value.folderPath))
    && typeof value.start === 'number'
    && Number.isFinite(value.start)
    && typeof value.end === 'number'
    && Number.isFinite(value.end)
    && value.end >= value.start
    && (value.audioStart === undefined || typeof value.audioStart === 'number' && Number.isFinite(value.audioStart))
    && (value.audioEnd === undefined || typeof value.audioEnd === 'number' && Number.isFinite(value.audioEnd))
    && Boolean(nonEmptyString(value.lastSeenAt));
}

function isSentenceAudio(value: unknown): value is SentenceAudio {
  if (!isRecord(value)) return false;
  if (value.kind === 'session') return true;
  if (value.kind !== 'tts') return false;
  return Boolean(nonEmptyString(value.key))
    && isReferenceAudioProvider(value.provider)
    && Boolean(nonEmptyString(value.voice))
    && Boolean(nonEmptyString(value.model))
    && Boolean(nonEmptyString(value.mimeType))
    && typeof value.bytes === 'number'
    && Number.isFinite(value.bytes)
    && value.bytes > 0
    && typeof value.durationSeconds === 'number'
    && Number.isFinite(value.durationSeconds)
    && value.durationSeconds > 0
    && Boolean(nonEmptyString(value.sha256))
    && Boolean(nonEmptyString(value.generatedAt));
}

export function isSentenceReference(value: unknown): value is SentenceReference {
  if (!isRecord(value)) return false;
  if (value.version !== SENTENCE_REFERENCE_VERSION) return false;
  if (!nonEmptyString(value.id) || !nonEmptyString(value.text) || !nonEmptyString(value.normalizedText)) return false;
  if (!Array.isArray(value.words) || !value.words.every((word) => typeof word === 'string' && word.trim())) return false;
  if (!isRecord(value.occurrences) || !Object.values(value.occurrences).every((count) => typeof count === 'number' && Number.isFinite(count) && count >= 0)) return false;
  if (!Array.isArray(value.sources) || !value.sources.every(isSentenceSource)) return false;
  if (!isSentenceAudio(value.audio)) return false;
  return Boolean(nonEmptyString(value.createdAt)) && Boolean(nonEmptyString(value.updatedAt));
}
