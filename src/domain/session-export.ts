import type { DictionaryIndex, ParsedSession } from './models';

export type VocabularyExportFormat = 'hanzi' | 'enriched' | 'context';

const LATIN_OR_NUMBER = /[\p{Script=Latin}\p{Number}]/u;
const HANZI = /\p{Script=Han}/u;

function compact(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function joinWordTimings(words: ParsedSession['words']): string {
  return words.reduce((text, word) => {
    const token = compact(word.text);
    if (!token) return text;
    const previous = text.at(-1) ?? '';
    const needsSpace = Boolean(previous && LATIN_OR_NUMBER.test(previous) && LATIN_OR_NUMBER.test(token[0]));
    return `${text}${needsSpace ? ' ' : ''}${token}`;
  }, '');
}

export function buildCleanSessionText(parsed: ParsedSession): string {
  const segments = parsed.segments.map((segment) => compact(segment.text)).filter(Boolean);
  return segments.length ? segments.join('\n') : joinWordTimings(parsed.words);
}

export function buildWordRangeText(words: ParsedSession['words'], firstIndex: number, secondIndex: number): string {
  if (!words.length) return '';
  const start = Math.max(0, Math.min(firstIndex, secondIndex, words.length - 1));
  const end = Math.max(0, Math.min(Math.max(firstIndex, secondIndex), words.length - 1));
  return joinWordTimings(words.slice(start, end + 1));
}

export function buildBilingualSessionText(parsed: ParsedSession): string {
  if (!parsed.segments.some((segment) => compact(segment.translation ?? ''))) return '';
  return parsed.segments
    .map((segment) => {
      const chinese = compact(segment.text);
      const translation = compact(segment.translation ?? '');
      return [chinese, translation].filter(Boolean).join('\n');
    })
    .filter(Boolean)
    .join('\n\n');
}

function firstContext(parsed: ParsedSession, word: string): string | undefined {
  return parsed.segments.find((segment) => compact(segment.text).includes(word))?.text.trim();
}

export function buildSessionVocabulary(
  parsed: ParsedSession,
  dictionary: DictionaryIndex,
  format: VocabularyExportFormat,
): string {
  const seen = new Set<string>();
  const lines: string[] = [];

  for (const timing of parsed.words) {
    const word = compact(timing.text);
    if (!word || seen.has(word) || !HANZI.test(word)) continue;
    const entry = dictionary.get(word);
    if (!entry) continue;
    seen.add(word);

    if (format === 'hanzi') {
      lines.push(word);
      continue;
    }

    const summary = [entry.hanzi, entry.pinyin, entry.meaning].filter(Boolean).join(' | ');
    const context = format === 'context' ? firstContext(parsed, word) : undefined;
    lines.push(context ? `${summary}\nContexto: ${context}` : summary);
  }

  return lines.join(format === 'context' ? '\n\n' : '\n');
}

export function safeSessionFilename(name: string): string {
  const safe = name.normalize('NFKC').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').replace(/\s+/g, ' ').trim();
  return safe || 'sesion-mo-reader';
}
