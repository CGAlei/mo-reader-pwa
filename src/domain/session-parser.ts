import { finiteNumber, isRecord, nonEmptyString } from './guards';
import type { ParsedSession, SubtitleSegment, WordTiming } from './models';

const WORD_CONTENT = /[\p{Script=Han}\p{Letter}\p{Number}]/u;
const PUNCTUATION_ONLY = /^[。！？.!?，、；：,;:“”‘’「」『』【】《》〈〉（）()［］｛｝{}"'\-—…\s]+$/u;

export function buildTimedSubtitleSegments(words: readonly WordTiming[]): SubtitleSegment[] {
  const segments: SubtitleSegment[] = [];
  let current: WordTiming[] = [];
  let text = '';
  let start = -1;
  words.forEach((word, index) => {
    if (start < 0) start = word.start;
    current.push(word);
    text += word.text;
    const next = words[index + 1];
    const sentenceEnd = /^[。！？.!?]+$/.test(word.text);
    const clauseEnd = /^[，、；：,;:]+$/.test(word.text);
    const longGap = Boolean(next && next.start - word.end > 1.2);
    const duration = word.end - start;
    // Si la siguiente palabra es puntuación, no cortamos por longitud: la
    // puntuación debe viajar con la frase que cierra.
    const nextIsPunctuation = Boolean(next && PUNCTUATION_ONLY.test(next.text.trim()));
    const shouldSplit = sentenceEnd
      || (clauseEnd && (text.length >= 10 || duration >= 3))
      || longGap
      || (text.length >= 40 && !nextIsPunctuation)
      || index === words.length - 1;
    if (!shouldSplit) return;
    const clean = text.trim();
    if (clean) {
      if (!WORD_CONTENT.test(clean)) {
        // Un segmento formado solo por puntuación no se puede traducir.
        // Se anexa al anterior para no romper el lote de traducción.
        const previous = segments[segments.length - 1];
        if (previous) {
          previous.text += clean;
          previous.end = Math.max(previous.end, word.end);
        }
      } else {
        segments.push({ text: clean, start, end: word.end });
      }
    }
    current = [];
    text = '';
    start = -1;
  });
  return segments;
}

interface RawWord {
  value: Record<string, unknown>;
  timestampMode: boolean;
}

function collectRawWords(input: unknown): RawWord[] {
  if (Array.isArray(input)) {
    return input.filter(isRecord).map((value) => ({ value, timestampMode: 'timestamp' in value }));
  }
  if (!isRecord(input)) return [];

  if (Array.isArray(input.word_segments)) {
    return input.word_segments.filter(isRecord).map((value) => ({ value, timestampMode: false }));
  }

  if (Array.isArray(input.segments)) {
    return input.segments
      .filter(isRecord)
      .flatMap((segment) => Array.isArray(segment.words) ? segment.words.filter(isRecord) : [])
      .map((value) => ({ value, timestampMode: false }));
  }

  return [];
}

function parseWords(input: unknown, warnings: string[]): WordTiming[] {
  const source = collectRawWords(input);
  const words: WordTiming[] = [];

  source.forEach(({ value, timestampMode }, index) => {
    const text = nonEmptyString(value.word) ?? nonEmptyString(value.text);
    if (!text) return;

    let start = timestampMode ? finiteNumber(value.timestamp) : finiteNumber(value.start);
    if (start === null) {
      warnings.push(`Palabra ${index + 1} sin tiempo inicial válido.`);
      return;
    }
    if (timestampMode) start /= 1000;

    let end = timestampMode ? null : finiteNumber(value.end);
    if (end === null) {
      const next = source[index + 1]?.value;
      const nextStartRaw = next
        ? (timestampMode ? finiteNumber(next.timestamp) : finiteNumber(next.start))
        : null;
      end = nextStartRaw === null ? start + 0.8 : (timestampMode ? nextStartRaw / 1000 : nextStartRaw);
    }

    if (end < start) {
      warnings.push(`Rango invertido corregido para "${text}".`);
      end = start;
    }
    words.push({ text, start, end });
  });

  if (words.some((word, index) => index > 0 && word.start < words[index - 1].start)) {
    // El orden temporal se normaliza de forma segura y no requiere ninguna acción del lector.
    words.sort((a, b) => a.start - b.start || a.end - b.end);
  }

  return words;
}

function parseSegments(input: unknown, warnings: string[]): SubtitleSegment[] {
  if (!isRecord(input) || !Array.isArray(input.segments)) return [];

  const segments: SubtitleSegment[] = [];
  input.segments.forEach((candidate, index) => {
    if (!isRecord(candidate)) return;
    const text = typeof candidate.text === 'string' ? candidate.text.trim() : '';
    const start = finiteNumber(candidate.start);
    const end = finiteNumber(candidate.end);
    if (start === null || end === null) {
      warnings.push(`Segmento ${index + 1} sin rango temporal válido.`);
      return;
    }
    segments.push({ text, start, end: Math.max(start, end) });
  });

  segments.sort((a, b) => a.start - b.start || a.end - b.end);
  return segments;
}

export function parseSessionJson(input: unknown): ParsedSession {
  const warnings: string[] = [];
  const words = parseWords(input, warnings);
  const segments = parseSegments(input, warnings);

  if (words.length === 0) warnings.push('No se encontraron timestamps por palabra.');
  if (segments.length === 0) warnings.push('No se encontraron segmentos de subtítulo.');

  return { words, segments, warnings };
}

export function mergeTranslations(
  segments: readonly SubtitleSegment[],
  translationJson: unknown,
  toleranceSeconds = 0.1,
): SubtitleSegment[] {
  const translated = parseSegments(translationJson, []);

  if (translated.length > segments.length && translated.every((segment, index) => isRecordTranslation(translationJson, segment.start, index, toleranceSeconds))) {
    return translated.map((segment, index) => ({
      ...segment,
      translation: extractTranslation(translationJson, segment.start, index, toleranceSeconds),
    }));
  }

  return segments.map((segment, index) => {
    const temporalMatch = translated.find((candidate) =>
      Math.abs(candidate.start - segment.start) < toleranceSeconds,
    );
    const fallback = temporalMatch ?? translated[index];
    if (!fallback || !isRecordTranslation(translationJson, fallback.start, index, toleranceSeconds)) {
      return { ...segment };
    }
    return { ...segment, translation: extractTranslation(translationJson, fallback.start, index, toleranceSeconds) };
  });
}

function translationCandidates(input: unknown): Record<string, unknown>[] {
  if (!isRecord(input) || !Array.isArray(input.segments)) return [];
  return input.segments.filter(isRecord);
}

function extractTranslation(input: unknown, start: number, index: number, tolerance: number): string | undefined {
  const candidates = translationCandidates(input);
  const matched = candidates.find((candidate) => {
    const candidateStart = finiteNumber(candidate.start);
    return candidateStart !== null && Math.abs(candidateStart - start) < tolerance;
  }) ?? candidates[index];
  return matched && typeof matched.translation === 'string' ? matched.translation.trim() || undefined : undefined;
}

function isRecordTranslation(input: unknown, start: number, index: number, tolerance: number): boolean {
  return extractTranslation(input, start, index, tolerance) !== undefined;
}
