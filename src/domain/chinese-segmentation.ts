import type { WordTiming } from './models';
import initJieba, { tokenize as tokenizeWithJieba } from 'jieba-wasm';

interface SegmentResult {
  segment: string;
  index: number;
  isWordLike?: boolean;
}

interface SegmenterLike {
  segment(input: string): Iterable<SegmentResult>;
}

const HAN = /\p{Script=Han}/u;
const WORD_CONTENT = /[\p{Script=Han}\p{Letter}\p{Number}]/u;
let jiebaReady: Promise<void> | null = null;

async function ensureJieba(): Promise<void> {
  if (!jiebaReady) {
    const initialization = typeof initJieba === 'function'
      ? initJieba().then(() => undefined)
      : Promise.resolve();
    jiebaReady = initialization.catch((reason) => {
      jiebaReady = null;
      throw reason;
    });
  }
  await jiebaReady;
}

export interface JiebaDiagnostic {
  available: boolean;
  sample: string;
  tokens: string[];
  message: string;
}

export async function diagnoseJieba(): Promise<JiebaDiagnostic> {
  const sample = '我发现，我们很好。';
  try {
    await ensureJieba();
    const tokens = tokenizeWithJieba(sample, 'default', true).map((token) => token.word).filter(Boolean);
    const available = tokens.includes('发现') && tokens.includes('我们');
    const message = available
      ? `Jieba activo · ${tokens.join(' | ')}`
      : `Jieba respondió, pero la prueba no reconoció las palabras esperadas · ${tokens.join(' | ')}`;
    console.info('[Mo Reader] Diagnóstico Jieba:', message);
    return { available, sample, tokens, message };
  } catch (reason) {
    const detail = reason instanceof Error ? reason.message : String(reason);
    const message = `Jieba no pudo cargar${detail ? ` · ${detail}` : ''}`;
    console.warn('[Mo Reader] Diagnóstico Jieba:', message, reason);
    return { available: false, sample, tokens: [], message };
  }
}

function createSegmenter(): SegmenterLike | null {
  const Constructor = (Intl as unknown as { Segmenter?: new (locale: string, options: { granularity: 'word' }) => SegmenterLike }).Segmenter;
  return Constructor ? new Constructor('zh-CN', { granularity: 'word' }) : null;
}

function refineWithDictionary(text: string, knownWords: ReadonlySet<string>): string[] {
  const characters = [...text];
  if (characters.length < 2 || knownWords.has(text)) return [text];
  const pieces: string[] = [];
  let cursor = 0;
  let foundCompound = false;
  while (cursor < characters.length) {
    let match = '';
    const maximum = Math.min(8, characters.length - cursor);
    for (let length = maximum; length >= 2; length -= 1) {
      const candidate = characters.slice(cursor, cursor + length).join('');
      if (knownWords.has(candidate)) {
        match = candidate;
        foundCompound = true;
        break;
      }
    }
    if (!match) match = characters[cursor];
    pieces.push(match);
    cursor += [...match].length;
  }
  const allSinglesKnown = characters.every((character) => knownWords.has(character));
  return foundCompound || allSinglesKnown ? pieces : [text];
}

export function segmentChineseWordTimings(units: readonly WordTiming[], knownWords: ReadonlySet<string> = new Set()): WordTiming[] {
  const segmenter = createSegmenter();
  if (!segmenter || !units.length) return [...units];

  const spans: Array<WordTiming & { from: number; to: number }> = [];
  let offset = 0;
  for (const unit of units) {
    const length = unit.text.length;
    if (!length) continue;
    spans.push({ ...unit, from: offset, to: offset + length });
    offset += length;
  }
  const text = spans.map((item) => item.text).join('');
  const output: WordTiming[] = [];

  for (const candidate of segmenter.segment(text)) {
    if (candidate.isWordLike === false || !WORD_CONTENT.test(candidate.segment)) {
      const covered = spans.filter((item) => item.to > candidate.index && item.from < candidate.index + candidate.segment.length);
      if (covered.length && candidate.segment) output.push({ text: candidate.segment, start: covered[0].start, end: covered.at(-1)!.end });
      continue;
    }
    const pieces = HAN.test(candidate.segment) ? refineWithDictionary(candidate.segment, knownWords) : [candidate.segment];
    let localOffset = candidate.index;
    for (const piece of pieces) {
      const pieceEnd = localOffset + piece.length;
      const covered = spans.filter((item) => item.to > localOffset && item.from < pieceEnd);
      if (covered.length) output.push({ text: piece, start: covered[0].start, end: covered.at(-1)!.end });
      localOffset = pieceEnd;
    }
  }
  return output.length ? output : [...units];
}

export async function segmentChineseWordTimingsWithJieba(
  units: readonly WordTiming[],
): Promise<WordTiming[]> {
  if (!units.length) return [];
  try {
    await ensureJieba();
    const spans: Array<WordTiming & { from: number; to: number }> = [];
    let offset = 0;
    for (const unit of units) {
      if (!unit.text.length) continue;
      spans.push({ ...unit, from: offset, to: offset + unit.text.length });
      offset += unit.text.length;
    }
    const text = spans.map((item) => item.text).join('');
    const output = tokenizeWithJieba(text, 'default', true).flatMap((token) => {
      const covered = spans.filter((item) => item.to > token.start && item.from < token.end);
      return covered.length && token.word
        ? [{ text: token.word, start: covered[0].start, end: covered.at(-1)!.end }]
        : [];
    });
    return output.length ? output : segmentChineseWordTimings(units);
  } catch (reason) {
    console.warn('[Mo Reader] Jieba no pudo inicializarse; se usa la segmentación compatible del navegador.', reason);
    return segmentChineseWordTimings(units);
  }
}

export function looksCharacterSegmented(words: readonly WordTiming[]): boolean {
  if (words.length < 20) return false;
  const singleHan = words.filter((word) => [...word.text].length === 1 && HAN.test(word.text)).length;
  return singleHan / words.length >= 0.8;
}
