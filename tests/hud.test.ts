import { describe, expect, it } from 'vitest';
import { buildHudTimeline, findHudEntry, firstMeanings, isValidHudWord, splitMeanings } from '../src/domain/hud';
import type { DictionaryIndex } from '../src/domain/models';

const dictionary: DictionaryIndex = new Map([
  ['焦虑', { hanzi: '焦虑', pinyin: 'jiāolǜ', meaning: 'ansiedad / inquietud / angustia', hoverCount: 0 }],
  ['未来', { hanzi: '未来', pinyin: 'wèilái', meaning: 'futuro; porvenir', hoverCount: 0 }],
  ['存在', { hanzi: '存在', pinyin: 'cúnzài', meaning: 'existir', hoverCount: 0 }],
]);

describe('HUD timeline', () => {
  it('filtra puntuación, palabras cortas y palabras ausentes', () => {
    expect(isValidHudWord('焦虑', dictionary)).toBe(true);
    expect(isValidHudWord('，', dictionary)).toBe(false);
    expect(isValidHudWord('我', dictionary)).toBe(false);
    expect(isValidHudWord('未知', dictionary)).toBe(false);
  });

  it('prolonga gaps cortos y deja que la siguiente palabra gane', () => {
    const timeline = buildHudTimeline([
      { text: '焦虑', start: 1, end: 1.4 },
      { text: '，', start: 1.4, end: 1.5 },
      { text: '未来', start: 1.8, end: 2.2 },
    ], dictionary);

    expect(timeline[0].displayUntil).toBeCloseTo(1.7);
    expect(findHudEntry(timeline, 1.6)?.entry.hanzi).toBe('焦虑');
    expect(findHudEntry(timeline, 1.75)).toBeNull();
    expect(findHudEntry(timeline, 1.8)?.entry.hanzi).toBe('未来');
  });

  it('prolonga gaps largos sin exceder cinco segundos', () => {
    const timeline = buildHudTimeline([
      { text: '焦虑', start: 1, end: 2 },
      { text: '未来', start: 20, end: 21 },
    ], dictionary);

    expect(timeline[0].displayUntil).toBe(7);
    expect(findHudEntry(timeline, 6.9)?.entry.hanzi).toBe('焦虑');
    expect(findHudEntry(timeline, 7)).toBeNull();
  });

  it('mantiene la última palabra tres segundos al final', () => {
    const timeline = buildHudTimeline([{ text: '存在', start: 4, end: 5 }], dictionary);
    expect(findHudEntry(timeline, 7.9)?.entry.hanzi).toBe('存在');
    expect(findHudEntry(timeline, 8)).toBeNull();
  });
});

describe('firstMeanings', () => {
  it('prioriza las primeras dos acepciones', () => {
    expect(firstMeanings('ansiedad / inquietud / angustia')).toBe('ansiedad / inquietud');
    expect(firstMeanings('futuro; porvenir')).toBe('futuro / porvenir');
    expect(firstMeanings('existir')).toBe('existir');
  });

  it('separa hasta tres significados completos para el modal', () => {
    expect(splitMeanings('uno / una / primer')).toEqual(['uno', 'una', 'primer']);
    expect(splitMeanings('futuro; porvenir')).toEqual(['futuro', 'porvenir']);
    expect(splitMeanings(' existir ')).toEqual(['existir']);
    expect(splitMeanings('uno / dos / tres / cuatro')).toEqual(['uno', 'dos', 'tres']);
  });
});
