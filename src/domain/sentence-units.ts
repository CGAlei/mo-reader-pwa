import type { SubtitleSegment, WordTiming } from './models';

/**
 * Una oración reconstruida desde los timestamps por palabra.
 *
 * `start`/`end` son los límites reales de las palabras. `audioStart`/`audioEnd`
 * incluyen el margen de seguridad para reproducir el fragmento sin cortar la
 * primera ni la última palabra.
 */
export interface SentenceUnit {
  text: string;
  normalizedText: string;
  translation?: string;
  start: number;
  end: number;
  words: string[];
  audioStart: number;
  audioEnd: number;
}

export interface BuildSentenceOptions {
  /** Margen antes de la primera palabra. */
  preRollSeconds?: number;
  /** Margen después de la última palabra. */
  postRollSeconds?: number;
  /** Separación mínima entre oraciones al recortar el audio. */
  neighborGapSeconds?: number;
  /** Longitud máxima antes de aplicar el respaldo por segmentos o silencios. */
  maxCharacters?: number;
  /** Duración máxima antes de aplicar el respaldo. */
  maxDurationSeconds?: number;
  /** Silencio que se usa como corte cuando no hay puntuación. */
  fallbackGapSeconds?: number;
}

interface DraftSentence {
  startIndex: number;
  endIndex: number;
}

const TERMINATORS = new Set(['。', '.', '！', '？', '!', '?', '：', ':']);
const CLOSING = new Set(['”', '’', '」', '』', '】', '》', '〉', '〕', '］', '｝', '"', "'", ')', '）', ']', '}']);
const WORD_CONTENT = /[\p{Script=Han}\p{Letter}\p{Number}]/u;
const ELLIPSIS = /(?:\.{2,}|…+)$/u;

const DEFAULT_PRE_ROLL = 0.15;
const DEFAULT_POST_ROLL = 0.3;
const DEFAULT_NEIGHBOR_GAP = 0.04;
const DEFAULT_MAX_CHARACTERS = 180;
const DEFAULT_MAX_DURATION = 30;
const DEFAULT_FALLBACK_GAP = 1.2;

function trimEnd(value: string): string {
  // No eliminar saltos de línea: son un límite de oración explícito.
  return value.replace(/[ \t]+$/u, '');
}

function isClosingOnly(value: string): boolean {
  const text = value.trim();
  return text.length > 0 && [...text].every((character) => CLOSING.has(character));
}

/**
 * ¿La palabra cierra una oración?
 *
 * Acepta terminadores al final, incluso si van seguidos de comillas o
 * paréntesis de cierre. No corta puntos suspensivos ni decimales.
 */
function endsSentence(value: string, nextValue?: string): boolean {
  const text = trimEnd(value);
  if (!text) return false;
  if (text.includes('\n')) return true;

  let index = text.length - 1;
  while (index >= 0 && CLOSING.has(text[index])) index -= 1;
  if (index < 0) return false;

  const terminator = text[index];
  if (!TERMINATORS.has(terminator)) return false;

  if (terminator === '.') {
    if (ELLIPSIS.test(text.slice(0, index + 1))) return false;
    const before = text[index - 1];
    const next = nextValue?.trimStart().at(0);
    if (before && /\d/u.test(before) && next && /\d/u.test(next)) return false;
  }

  if (terminator === ':') {
    const before = text[index - 1];
    const next = nextValue?.trimStart().at(0);
    if (before && /\d/u.test(before) && next && /\d/u.test(next)) return false;
  }

  return true;
}

/**
 * Clave estable para deduplicar oraciones. No se usa para mostrar ni para TTS.
 */
export function normalizeSentenceText(text: string): string {
  return text
    .normalize('NFKC')
    .trim()
    .replace(/\s+/gu, ' ')
    .replace(/[“”„‟«»「」『』]/gu, '"')
    .replace(/[‘’‚‛]/gu, "'")
    .replace(/[，、]/gu, ',')
    .replace(/。/gu, '.')
    .replace(/！/gu, '!')
    .replace(/？/gu, '?')
    .replace(/：/gu, ':')
    .replace(/；/gu, ';')
    .toLocaleLowerCase();
}

function contentTokens(words: readonly WordTiming[]): string[] {
  const tokens: string[] = [];
  for (const word of words) {
    const token = word.text.trim();
    if (!token || !WORD_CONTENT.test(token)) continue;
    tokens.push(token);
  }
  return tokens;
}

function translationFor(start: number, end: number, segments: readonly SubtitleSegment[]): string | undefined {
  const values = segments
    .filter((segment) => Boolean(segment.translation?.trim()) && segment.end > start && segment.start < end)
    .sort((left, right) => left.start - right.start)
    .map((segment) => segment.translation!.trim());
  if (values.length === 0) return undefined;
  return [...new Set(values)].join(' ');
}

function finalizeDraft(
  draft: DraftSentence,
  words: readonly WordTiming[],
  segments: readonly SubtitleSegment[],
): SentenceUnit | null {
  const slice = words.slice(draft.startIndex, draft.endIndex + 1);
  const text = slice.map((word) => word.text).join('').trim();
  if (!text || !WORD_CONTENT.test(text)) return null;

  const first = slice[0];
  const last = slice[slice.length - 1];
  if (!first || !last) return null;

  return {
    text,
    normalizedText: normalizeSentenceText(text),
    translation: translationFor(first.start, last.end, segments),
    start: first.start,
    end: last.end,
    words: contentTokens(slice),
    audioStart: first.start,
    audioEnd: last.end,
  };
}

function buildDrafts(words: readonly WordTiming[]): DraftSentence[] {
  const drafts: DraftSentence[] = [];
  let start = 0;
  let index = 0;

  while (index < words.length) {
    const word = words[index];
    if (!word.text.trim() && !word.text.includes('\n')) {
      index += 1;
      continue;
    }

    if (endsSentence(word.text, words[index + 1]?.text)) {
      let end = index;
      while (end + 1 < words.length && isClosingOnly(words[end + 1].text)) end += 1;
      drafts.push({ startIndex: start, endIndex: end });
      start = end + 1;
      index = end + 1;
      continue;
    }

    index += 1;
  }

  if (start < words.length) drafts.push({ startIndex: start, endIndex: words.length - 1 });
  return drafts;
}

function buildFromSegments(
  words: readonly WordTiming[],
  segments: readonly SubtitleSegment[],
): SentenceUnit[] {
  const units: SentenceUnit[] = [];
  for (const segment of segments) {
    const slice = words.filter((word) => word.end > segment.start && word.start < segment.end);
    const text = (segment.text.trim() || slice.map((word) => word.text).join('')).trim();
    if (!text || !WORD_CONTENT.test(text)) continue;

    const first = slice[0];
    const last = slice[slice.length - 1];
    const start = first?.start ?? segment.start;
    const end = last?.end ?? segment.end;

    units.push({
      text,
      normalizedText: normalizeSentenceText(text),
      translation: segment.translation?.trim() || undefined,
      start,
      end,
      words: contentTokens(slice),
      audioStart: start,
      audioEnd: end,
    });
  }
  return units;
}

function buildFromWindows(
  words: readonly WordTiming[],
  segments: readonly SubtitleSegment[],
  options: BuildSentenceOptions,
): SentenceUnit[] {
  const maxCharacters = options.maxCharacters ?? 40;
  const fallbackGap = options.fallbackGapSeconds ?? DEFAULT_FALLBACK_GAP;
  const units: SentenceUnit[] = [];
  let startIndex = 0;
  let characters = 0;

  const emit = (endIndex: number) => {
    const unit = finalizeDraft({ startIndex, endIndex }, words, segments);
    if (unit) units.push(unit);
    startIndex = endIndex + 1;
    characters = 0;
  };

  words.forEach((word, index) => {
    characters += [...word.text].length;
    const next = words[index + 1];
    const gap = next ? next.start - word.end : Number.POSITIVE_INFINITY;
    if (!next || characters >= maxCharacters || gap > fallbackGap) emit(index);
  });

  return units;
}

function splitLongUnit(
  unit: SentenceUnit,
  words: readonly WordTiming[],
  segments: readonly SubtitleSegment[],
  options: BuildSentenceOptions,
): SentenceUnit[] {
  const maxCharacters = options.maxCharacters ?? DEFAULT_MAX_CHARACTERS;
  const maxDuration = options.maxDurationSeconds ?? DEFAULT_MAX_DURATION;
  const fallbackGap = options.fallbackGapSeconds ?? DEFAULT_FALLBACK_GAP;
  if ([...unit.text].length <= maxCharacters && unit.end - unit.start <= maxDuration) return [unit];

  const indexed = words
    .map((word, index) => ({ word, index }))
    .filter(({ word }) => word.start >= unit.start - 0.001 && word.end <= unit.end + 0.001);
  if (indexed.length <= 1) return [unit];

  const chunks: SentenceUnit[] = [];
  let start = 0;
  let characters = 0;

  const emit = (end: number) => {
    const finalized = finalizeDraft({ startIndex: indexed[start].index, endIndex: indexed[end].index }, words, segments);
    if (finalized) chunks.push(finalized);
    start = end + 1;
    characters = 0;
  };

  indexed.forEach(({ word }, position) => {
    characters += [...word.text].length;
    const next = indexed[position + 1]?.word;
    const gap = next ? next.start - word.end : Number.POSITIVE_INFINITY;
    const duration = word.end - indexed[start].word.start;
    if (!next || characters >= maxCharacters || duration >= maxDuration || gap > fallbackGap) emit(position);
  });

  return chunks.length > 0 ? chunks : [unit];
}

function dedupeUnits(units: readonly SentenceUnit[]): SentenceUnit[] {
  const seen = new Set<string>();
  return units.filter((unit) => {
    if (!unit.normalizedText || seen.has(unit.normalizedText)) return false;
    seen.add(unit.normalizedText);
    return true;
  });
}

function applyAudioBounds(units: readonly SentenceUnit[], options: BuildSentenceOptions): SentenceUnit[] {
  const preRoll = options.preRollSeconds ?? DEFAULT_PRE_ROLL;
  const postRoll = options.postRollSeconds ?? DEFAULT_POST_ROLL;
  const neighborGap = options.neighborGapSeconds ?? DEFAULT_NEIGHBOR_GAP;

  return units.map((unit, index) => {
    const previous = units[index - 1];
    const next = units[index + 1];

    let audioStart = Math.max(0, unit.start - preRoll);
    if (previous) audioStart = Math.max(audioStart, Math.min(previous.end + neighborGap, unit.start));

    let audioEnd = unit.end + postRoll;
    if (next) audioEnd = Math.min(audioEnd, Math.max(next.start - neighborGap, unit.end));

    if (audioEnd <= audioStart) {
      audioStart = unit.start;
      audioEnd = Math.max(unit.end, unit.start + 0.2);
    }

    return { ...unit, audioStart, audioEnd };
  });
}

/**
 * Construye las oraciones de una sesión.
 *
 * Regla principal: cierran oración `。 . ！ ？ ! ? ： :` y los saltos de
 * párrafo. Las comas, punto y coma, enumeraciones, comillas, guiones y puntos
 * suspensivos quedan dentro de la oración.
 *
 * Si la sesión no tiene puntuación, se usan los segmentos como respaldo. Si una
 * oración es demasiado larga, se parte por segmentos, silencios o longitud.
 */
export function buildSentenceUnits(
  words: readonly WordTiming[],
  segments: readonly SubtitleSegment[] = [],
  options: BuildSentenceOptions = {},
): SentenceUnit[] {
  const timedWords = words
    .filter((word) => word.text.length > 0 && Number.isFinite(word.start) && Number.isFinite(word.end))
    .map((word) => ({ ...word, end: Math.max(word.start, word.end) }));

  if (timedWords.length === 0) return applyAudioBounds(buildFromSegments(timedWords, segments), options);

  const hasTerminator = timedWords.some((word, index) => endsSentence(word.text, timedWords[index + 1]?.text));
  let units = buildDrafts(timedWords)
    .map((draft) => finalizeDraft(draft, timedWords, segments))
    .filter((unit): unit is SentenceUnit => unit !== null);

  if ((!hasTerminator && segments.length > 0) || units.length === 0) {
    units = buildFromSegments(timedWords, segments);
  }
  if (units.length === 0) {
    units = buildFromWindows(timedWords, segments, options);
  }

  units = units.flatMap((unit) => splitLongUnit(unit, timedWords, segments, options));
  return applyAudioBounds(dedupeUnits(units), options);
}

/**
 * Cuenta las apariciones de una palabra dentro de una oración.
 *
 * Primero usa los tokens exactos. Si no hay coincidencia y la palabra tiene dos
 * o más caracteres, busca por subcadena para cubrir palabras que el segmentador
 * partió de otra forma.
 */
export function countWordOccurrences(sentence: Pick<SentenceUnit, 'text' | 'words'>, word: string): number {
  const target = word.trim();
  if (!target) return 0;

  const tokenCount = sentence.words.filter((token) => token === target).length;
  if (tokenCount > 0) return tokenCount;
  if ([...target].length < 2) return 0;

  let count = 0;
  let index = 0;
  while ((index = sentence.text.indexOf(target, index)) >= 0) {
    count += 1;
    index += target.length;
  }
  return count;
}

export function sentenceContainsWord(sentence: Pick<SentenceUnit, 'text' | 'words'>, word: string): boolean {
  return countWordOccurrences(sentence, word) > 0;
}
