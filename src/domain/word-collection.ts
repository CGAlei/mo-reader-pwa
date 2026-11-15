import type { WordPartOfSpeech, WordRecord } from './enrichment';

export type WordPeriod = 'today' | '7d' | '30d' | '90d' | 'all';
export type WordStateFilter = 'all' | 'review' | 'favorite' | 'archived' | 'ignored';
export type WordSort = 'recent' | 'interest' | 'added';
export type WordSyllableFilter = 'all' | 'mono' | 'bi' | 'triPlus';
export type WordTypeFilter = 'all' | 'noun' | 'audio';
export type WordContentFilter = 'all' | 'audio' | 'collocations' | 'tutor';
export type SortDirection = 'asc' | 'desc';

const UMLAUTS = /[üǖǘǚǜ]/g;
const HAN_ONLY = /^[\u3400-\u9fff]+$/;
const MAX_FREE_LOOKUP_LENGTH = 20;

function compact(value: string): string {
  return value.toLocaleLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\s'’·-]+/g, '');
}

function pinyinSyllableCount(record: WordRecord): number {
  const pinyin = record.pinyin.trim();
  if (!pinyin) return Array.from(record.word).length;
  const separated = pinyin.split(/\s+/).filter(Boolean);
  if (separated.length > 1) return separated.length;
  const marked = pinyin.match(/[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]|[1-5]/gi);
  if (marked && marked.length > 0) return marked.length;
  return Array.from(record.word).length;
}

export function pinyinSearchAliases(value: string): string[] {
  const withV = compact(value.toLocaleLowerCase().replace(UMLAUTS, 'v'));
  const withU = compact(value.toLocaleLowerCase().replace(UMLAUTS, 'u'));
  return withV === withU ? [withU] : [withV, withU];
}

export function matchesWordSearch(record: WordRecord, query: string): boolean {
  const trimmed = query.trim();
  if (!trimmed) return true;
  const normalizedQuery = compact(trimmed);
  const queryAliases = pinyinSearchAliases(trimmed);
  return compact(record.word).includes(normalizedQuery)
    || compact(record.meaning).includes(normalizedQuery)
    || record.tags.some((tag) => compact(tag).includes(normalizedQuery))
    || record.semanticTags.some((tag) => compact(tag).includes(normalizedQuery))
    || record.relatedWords.some((relation) => compact(relation.word).includes(normalizedQuery))
    || pinyinSearchAliases(record.pinyin).some((candidate) => queryAliases.some((needle) => candidate.includes(needle)));
}

export function isFreeLookupQuery(query: string): boolean {
  const trimmed = query.trim();
  if (!trimmed) return false;
  if ([...trimmed].length > MAX_FREE_LOOKUP_LENGTH) return false;
  return HAN_ONLY.test(trimmed);
}

export function periodStart(period: WordPeriod, now: Date): number | null {
  if (period === 'all') return null;
  if (period === 'today') return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const days = period === '7d' ? 7 : period === '30d' ? 30 : 90;
  return now.getTime() - days * 86_400_000;
}

export interface WordCollectionQuery {
  search: string;
  period: WordPeriod;
  state: WordStateFilter;
  sort: WordSort;
  direction: SortDirection;
  partOfSpeech?: WordPartOfSpeech | 'all';
  syllables?: WordSyllableFilter;
  wordType?: WordTypeFilter;
  content?: WordContentFilter;
  collocationWords?: ReadonlySet<string>;
  tutorWords?: ReadonlySet<string>;
  reviewWords?: ReadonlySet<string>;
}

export function queryWordRecords(records: readonly WordRecord[], query: WordCollectionQuery, now = new Date()): WordRecord[] {
  const since = periodStart(query.period, now);
  const filtered = records.filter((record) => {
    if (!matchesWordSearch(record, query.search)) return false;
    if (since !== null && Date.parse(record.lastSeenAt) < since) return false;
    if (query.state === 'archived' && record.collectionStatus !== 'archived') return false;
    if (query.state === 'ignored' && record.collectionStatus !== 'ignored') return false;
    if (query.state !== 'archived' && query.state !== 'ignored' && record.collectionStatus !== 'active') return false;
    if (query.state === 'favorite' && !record.favorite) return false;
    if (query.state === 'review' && !query.reviewWords?.has(record.word)) return false;
    if (query.partOfSpeech && query.partOfSpeech !== 'all' && !record.partOfSpeech.includes(query.partOfSpeech)) return false;
    if (query.wordType === 'noun' && !record.partOfSpeech.includes('noun')) return false;
    if (query.wordType === 'audio' && !record.hasAudio) return false;
    if (query.content === 'audio' && !record.hasAudio) return false;
    if (query.content === 'collocations' && !query.collocationWords?.has(record.word)) return false;
    if (query.content === 'tutor' && !query.tutorWords?.has(record.word)) return false;
    if (query.syllables && query.syllables !== 'all') {
      const syllables = pinyinSyllableCount(record);
      if (query.syllables === 'mono' && syllables !== 1) return false;
      if (query.syllables === 'bi' && syllables !== 2) return false;
      if (query.syllables === 'triPlus' && syllables < 3) return false;
    }
    return true;
  });
  const multiplier = query.direction === 'asc' ? 1 : -1;
  return filtered.sort((left, right) => {
    let comparison = 0;
    if (query.sort === 'interest') comparison = left.interestScore - right.interestScore;
    else if (query.sort === 'added') comparison = left.firstSeenAt.localeCompare(right.firstSeenAt);
    else comparison = left.lastSeenAt.localeCompare(right.lastSeenAt);
    return comparison * multiplier || left.word.localeCompare(right.word);
  });
}
