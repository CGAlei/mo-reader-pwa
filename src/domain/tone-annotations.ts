import { pinyin } from 'pinyin-pro';

/**
 * Tono de cada carácter de una palabra.
 * 0 = tono neutro (sin marca), null = carácter sin anotación (puntuación, latín…).
 */
export type ToneNumber = 0 | 1 | 2 | 3 | 4;
export type WordTones = ReadonlyArray<ToneNumber | null>;

const HAN_CHARACTER = /\p{Script=Han}/u;

const TONE_READINGS: ReadonlyArray<readonly [ToneNumber, RegExp]> = [
  [1, /[āēīōūǖ]/],
  [2, /[áéíóúǘ]/],
  [3, /[ǎěǐǒǔǚ]/],
  [4, /[àèìòùǜ]/],
];

export function isHanCharacter(char: string): boolean {
  return HAN_CHARACTER.test(char);
}

/** Comprueba si una cadena contiene al menos un carácter Han. */
export function hasHanCharacter(text: string): boolean {
  return HAN_CHARACTER.test(text);
}

/** Extrae el tono de una sílaba pinyin (con diacrítico o con sufijo numérico). */
export function toneNumberFromPinyinSyllable(syllable: string): ToneNumber {
  const value = syllable.normalize('NFC').toLocaleLowerCase();
  for (const [tone, pattern] of TONE_READINGS) {
    if (pattern.test(value)) return tone;
  }
  const numeric = value.match(/([1-4])$/);
  return numeric ? Number(numeric[1]) as ToneNumber : 0;
}

function tonesFromOverride(word: string, overridePinyin?: string): WordTones | null {
  if (!overridePinyin?.trim()) return null;
  const syllables = overridePinyin.trim().split(/\s+/).filter(Boolean);
  const characters = [...word];
  const hanIndexes: number[] = [];
  characters.forEach((char, index) => {
    if (isHanCharacter(char)) hanIndexes.push(index);
  });
  if (!hanIndexes.length || syllables.length !== hanIndexes.length) return null;
  const tones: Array<ToneNumber | null> = characters.map(() => null);
  hanIndexes.forEach((characterIndex, index) => {
    tones[characterIndex] = toneNumberFromPinyinSyllable(syllables[index]);
  });
  return tones;
}

/**
 * Devuelve un tono por carácter, alineado con `[...word]`.
 * El pinyin del léxico (si existe y encaja sílaba a sílaba) manda sobre pinyin-pro.
 */
export function buildWordTones(word: string, overridePinyin?: string): WordTones | null {
  const characters = [...word];
  if (!characters.some(isHanCharacter)) return null;

  const fromOverride = tonesFromOverride(word, overridePinyin);
  if (fromOverride) return fromOverride;

  const tones: Array<ToneNumber | null> = characters.map(() => null);
  const result = pinyin(word, {
    type: 'all',
    toneType: 'symbol',
    nonZh: 'consecutive',
    toneSandhi: false,
    traditional: true,
  });

  let cursor = 0;
  for (const item of result) {
    const originLength = [...item.origin].length;
    if (originLength === 0) continue;
    if (item.isZh && originLength === 1 && cursor < tones.length) {
      const tone = Number(item.num);
      tones[cursor] = tone >= 1 && tone <= 4 ? tone as ToneNumber : 0;
    }
    cursor += originLength;
  }
  return tones;
}

const toneCache = new Map<string, WordTones | null>();

/** Clase CSS de la marca visual; null para caracteres sin anotación. */
export function toneClassName(tone: ToneNumber | null): string | null {
  if (tone === null) return null;
  return tone === 0 ? 'tone-empty' : `tone-${tone}`;
}

/** Versión con caché para el render del karaoke. */
export function getWordTones(word: string, overridePinyin?: string): WordTones | null {
  const key = overridePinyin ? `${word}\u0000${overridePinyin}` : word;
  const cached = toneCache.get(key);
  if (cached !== undefined) return cached;
  if (toneCache.size >= 24_000) toneCache.clear();
  const tones = buildWordTones(word, overridePinyin);
  toneCache.set(key, tones);
  return tones;
}
