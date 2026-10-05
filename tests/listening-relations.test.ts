import { describe, expect, it } from 'vitest';
import type { WordRecord } from '../src/domain/enrichment';
import { listeningSimilarity, parsePinyinSyllables, phoneticSimilarity } from '../src/domain/listening-relations';

function record(word: string, pinyin: string, semanticTags: string[] = []): WordRecord {
  return { version: 2, word, pinyin, meaning: '', firstSeenAt: '', lastSeenAt: '', tapCount: 0, longPressCount: 0, insightGenerationCount: 0, audioPlayCount: 0, interestScore: 0, favorite: false, tags: [], collectionStatus: 'active', partOfSpeech: [], semanticTags, relatedWords: [], hasInsight: false, hasAudio: true, sessionIds: [] };
}

describe('relaciones para escucha', () => {
  it('conserva tonos y ü al normalizar pinyin', () => {
    expect(parsePinyinSyllables('nǚ ér')).toEqual([{ base: 'nv', tone: 3 }, { base: 'er', tone: 2 }]);
    expect(parsePinyinSyllables('lü4')).toEqual([{ base: 'lv', tone: 4 }]);
  });

  it('distingue semejanza fonética con tonos diferentes', () => {
    expect(phoneticSimilarity('mǎi', 'mài')).toBeGreaterThan(0.7);
    expect(phoneticSimilarity('mǎi', 'cái zhèng')).toBeLessThan(0.5);
  });

  it('reconoce relaciones semánticas explícitas y por etiqueta', () => {
    const left = record('安稳', 'ān wěn', ['estado']);
    left.relatedWords = [{ word: '稳定', type: 'synonym' }];
    const right = record('稳定', 'wěn dìng', ['estado']);
    expect(listeningSimilarity(left, right).explicit).toBe(1);
    expect(listeningSimilarity(left, right).overall).toBe(1);
  });
});
