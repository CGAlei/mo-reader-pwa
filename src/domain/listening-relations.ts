import type { WordRecord } from './enrichment';

export interface ListeningSimilarity {
  explicit: number;
  semantic: number;
  phonetic: number;
  overall: number;
  strongest: 'explicit' | 'semantic' | 'phonetic' | 'none';
}

interface PinyinSyllable {
  base: string;
  tone: number;
}

const TONE_MARKS: Record<string, number> = {
  '\u0304': 1,
  '\u0301': 2,
  '\u030c': 3,
  '\u0300': 4,
};

const EXPLICIT_WEIGHTS: Record<string, number> = {
  synonym: 1,
  antonym: 0.82,
  alternative: 0.9,
  collocation: 0.62,
};

function clamp(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function jaccard(left: readonly string[], right: readonly string[]): number {
  const a = new Set(left.map((item) => item.trim().toLocaleLowerCase()).filter(Boolean));
  const b = new Set(right.map((item) => item.trim().toLocaleLowerCase()).filter(Boolean));
  if (!a.size || !b.size) return 0;
  let intersection = 0;
  for (const item of a) if (b.has(item)) intersection += 1;
  return intersection / (a.size + b.size - intersection);
}

function editDistance(left: string, right: string): number {
  const previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let row = 1; row <= left.length; row += 1) {
    const current = [row];
    for (let column = 1; column <= right.length; column += 1) {
      current[column] = Math.min(
        current[column - 1] + 1,
        previous[column] + 1,
        previous[column - 1] + (left[row - 1] === right[column - 1] ? 0 : 1),
      );
    }
    previous.splice(0, previous.length, ...current);
  }
  return previous[right.length];
}

function stringSimilarity(left: string, right: string): number {
  if (!left || !right) return 0;
  return clamp(1 - editDistance(left, right) / Math.max(left.length, right.length));
}

export function parsePinyinSyllables(input: string): PinyinSyllable[] {
  return input
    .trim()
    .toLocaleLowerCase()
    .split(/[\s'’·-]+/)
    .filter(Boolean)
    .map((raw) => {
      let base = '';
      let tone = 5;
      const decomposed = raw.normalize('NFD');
      for (const character of decomposed) {
        if (TONE_MARKS[character]) tone = TONE_MARKS[character];
        else if (character === '\u0308' && base.endsWith('u')) base = `${base.slice(0, -1)}v`;
        else if (!/\p{M}/u.test(character) && /[a-zv0-5]/.test(character)) base += character;
      }
      const numberedTone = Number(base.at(-1));
      if (numberedTone >= 0 && numberedTone <= 5) {
        tone = numberedTone || 5;
        base = base.slice(0, -1);
      }
      return { base, tone };
    })
    .filter((item) => item.base);
}

export function phoneticSimilarity(leftPinyin: string, rightPinyin: string): number {
  const left = parsePinyinSyllables(leftPinyin);
  const right = parsePinyinSyllables(rightPinyin);
  if (!left.length || !right.length) return 0;
  const baseSimilarity = stringSimilarity(left.map((item) => item.base).join('|'), right.map((item) => item.base).join('|'));
  const comparable = Math.min(left.length, right.length);
  const toneSimilarity = comparable
    ? Array.from({ length: comparable }, (_, index) => left[index].tone === right[index].tone ? 1 : 0).reduce<number>((sum, value) => sum + value, 0) / Math.max(left.length, right.length)
    : 0;
  return clamp(baseSimilarity * 0.78 + toneSimilarity * 0.22);
}

function explicitSimilarity(left: WordRecord, right: WordRecord): number {
  const relations = [
    ...left.relatedWords.filter((relation) => relation.word === right.word),
    ...right.relatedWords.filter((relation) => relation.word === left.word),
  ];
  return relations.reduce((maximum, relation) => Math.max(maximum, EXPLICIT_WEIGHTS[relation.type] ?? 0.5), 0);
}

export function listeningSimilarity(left: WordRecord, right: WordRecord): ListeningSimilarity {
  if (left.word === right.word) return { explicit: 1, semantic: 1, phonetic: 1, overall: 1, strongest: 'explicit' };
  const explicit = explicitSimilarity(left, right);
  const tagSimilarity = jaccard(left.semanticTags, right.semanticTags);
  const partSimilarity = jaccard(left.partOfSpeech, right.partOfSpeech);
  const semantic = Math.max(explicit, clamp(tagSimilarity * 0.82 + partSimilarity * 0.18));
  const phonetic = phoneticSimilarity(left.pinyin, right.pinyin);
  const components = { explicit, semantic, phonetic };
  const strongest = (Object.entries(components).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'none') as ListeningSimilarity['strongest'];
  const overall = Math.max(explicit, semantic * 0.72 + phonetic * 0.28);
  return { explicit, semantic, phonetic, overall, strongest: overall > 0.12 ? strongest : 'none' };
}
