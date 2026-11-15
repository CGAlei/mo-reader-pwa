import { describe, expect, it } from 'vitest';
import type { WordRecord } from '../src/domain/enrichment';
import { isFreeLookupQuery, matchesWordSearch, pinyinSearchAliases, queryWordRecords } from '../src/domain/word-collection';

function record(word: string, pinyin: string, meaning: string, overrides: Partial<WordRecord> = {}): WordRecord {
  return { version: 2, word, pinyin, meaning, firstSeenAt: '2026-08-01T12:00:00.000Z', lastSeenAt: '2026-09-01T12:00:00.000Z', tapCount: 1, longPressCount: 0, insightGenerationCount: 0, audioPlayCount: 0, interestScore: 1, favorite: false, tags: [], collectionStatus: 'active', partOfSpeech: [], semanticTags: [], relatedWords: [], hasInsight: false, hasAudio: false, sessionIds: [], ...overrides } as WordRecord;
}

describe('colección de palabras', () => {
  it('encuentra pinyin sin tonos, espacios o mayúsculas', () => {
    const item = record('中国', 'Zhōng guó', 'China');
    expect(matchesWordSearch(item, 'zhongguo')).toBe(true);
    expect(matchesWordSearch(item, 'ZHONG GUO')).toBe(true);
  });

  it('acepta ü, v o u para escribir sílabas con diéresis', () => {
    const item = record('旅行', 'lǚxíng', 'viajar');
    expect(pinyinSearchAliases(item.pinyin)).toEqual(['lvxing', 'luxing']);
    expect(matchesWordSearch(item, 'lvxing')).toBe(true);
    expect(matchesWordSearch(item, 'luxing')).toBe(true);
  });

  it('combina período, favoritos y orden de interés', () => {
    const records = [
      record('旧', 'jiù', 'viejo', { favorite: true, interestScore: 9, lastSeenAt: '2026-06-01T12:00:00.000Z' }),
      record('新', 'xīn', 'nuevo', { favorite: true, interestScore: 5, lastSeenAt: '2026-09-01T12:00:00.000Z' }),
      record('看', 'kàn', 'mirar', { interestScore: 12, lastSeenAt: '2026-09-01T12:00:00.000Z' }),
    ];
    const result = queryWordRecords(records, { search: '', period: '30d', state: 'favorite', sort: 'interest', direction: 'desc' }, new Date('2026-09-02T12:00:00.000Z'));
    expect(result.map((item) => item.word)).toEqual(['新']);
  });

  it('busca etiquetas y mantiene archivadas e ignoradas fuera de la vista activa', () => {
    const records = [
      record('工作', 'gōngzuò', 'trabajo', { tags: ['oficina'] }),
      record('旧', 'jiù', 'viejo', { collectionStatus: 'archived' }),
      record('啊', 'a', 'partícula', { collectionStatus: 'ignored' }),
    ];
    const active = queryWordRecords(records, { search: 'oficina', period: 'all', state: 'all', sort: 'recent', direction: 'desc' });
    const archived = queryWordRecords(records, { search: '', period: 'all', state: 'archived', sort: 'recent', direction: 'desc' });
    expect(active.map((item) => item.word)).toEqual(['工作']);
    expect(archived.map((item) => item.word)).toEqual(['旧']);
  });

  it('filtra por categoría gramatical y busca temas o palabras relacionadas', () => {
    const records = [
      record('复苏', 'fù sū', 'recuperación', { partOfSpeech: ['verb'], semanticTags: ['economía'], relatedWords: [{ word: '恢复', type: 'synonym' }] }),
      record('稳定', 'wěndìng', 'estable', { partOfSpeech: ['adjective'], semanticTags: ['estado'], relatedWords: [] }),
    ];
    const verbs = queryWordRecords(records, { search: '', period: 'all', state: 'all', sort: 'recent', direction: 'desc', partOfSpeech: 'verb' });
    const related = queryWordRecords(records, { search: '恢复', period: 'all', state: 'all', sort: 'recent', direction: 'desc', partOfSpeech: 'all' });
    expect(verbs.map((item) => item.word)).toEqual(['复苏']);
    expect(related.map((item) => item.word)).toEqual(['复苏']);
  });

  it('muestra solamente las palabras inscritas en repaso', () => {
    const records = [record('学习', 'xuéxí', 'estudiar'), record('工作', 'gōngzuò', 'trabajar')];
    const result = queryWordRecords(records, { search: '', period: 'all', state: 'review', sort: 'recent', direction: 'desc', reviewWords: new Set(['学习']) });
    expect(result.map((item) => item.word)).toEqual(['学习']);
  });

  it('cuenta sílabas por grupos de pinyin y no por vocales', () => {
    const records = [
      record('学习', 'xué xí', 'estudiar'),
      record('中国人', 'Zhōng guó rén', 'persona china'),
      record('好', 'hǎo', 'bueno'),
    ];
    const bisyllables = queryWordRecords(records, { search: '', period: 'all', state: 'all', sort: 'recent', direction: 'desc', syllables: 'bi' });
    const trisyllables = queryWordRecords(records, { search: '', period: 'all', state: 'all', sort: 'recent', direction: 'desc', syllables: 'triPlus' });
    expect(bisyllables.map((item) => item.word)).toEqual(['学习']);
    expect(trisyllables.map((item) => item.word)).toEqual(['中国人']);
  });

  it('filtra por contenido: audio, combinaciones o tutor', () => {
    const records = [
      record('学习', 'xuéxí', 'estudiar', { hasAudio: true }),
      record('工作', 'gōngzuò', 'trabajar', { hasInsight: true }),
      record('支配', 'zhīpèi', 'dominar'),
    ];
    const withAudio = queryWordRecords(records, { search: '', period: 'all', state: 'all', sort: 'recent', direction: 'desc', content: 'audio' });
    const withTutor = queryWordRecords(records, { search: '', period: 'all', state: 'all', sort: 'recent', direction: 'desc', content: 'tutor', tutorWords: new Set(['工作']) });
    const withCollocations = queryWordRecords(records, { search: '', period: 'all', state: 'all', sort: 'recent', direction: 'desc', content: 'collocations', collocationWords: new Set(['支配']) });
    expect(withAudio.map((item) => item.word)).toEqual(['学习']);
    expect(withTutor.map((item) => item.word)).toEqual(['工作']);
    expect(withCollocations.map((item) => item.word)).toEqual(['支配']);
  });

  it('acepta consultas libres solo con hanzi y sin espacios', () => {
    expect(isFreeLookupQuery('研究生')).toBe(true);
    expect(isFreeLookupQuery('  研究生  ')).toBe(true);
    expect(isFreeLookupQuery('中国人')).toBe(true);
  });

  it('rechaza consultas libres vacías, latinas, pinyin, con espacios o demasiado largas', () => {
    expect(isFreeLookupQuery('')).toBe(false);
    expect(isFreeLookupQuery('   ')).toBe(false);
    expect(isFreeLookupQuery('hello')).toBe(false);
    expect(isFreeLookupQuery('yánjiūshēng')).toBe(false);
    expect(isFreeLookupQuery('研究生 learning')).toBe(false);
    expect(isFreeLookupQuery('研究生，')).toBe(false);
    expect(isFreeLookupQuery('学'.repeat(21))).toBe(false);
  });
});
