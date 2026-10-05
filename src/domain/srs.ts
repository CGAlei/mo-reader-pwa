import type { WordRecord } from './enrichment';

export type SrsRating = 'again' | 'hard' | 'good' | 'easy';
export type SrsGroup = 'all' | 'favorites' | 'recent:7d' | 'recent:30d' | `tag:${string}`;
export type SrsOrder = 'due' | 'recent' | 'interest';

export interface StoredFsrsCard {
  due: string;
  stability: number;
  difficulty: number;
  elapsedDays: number;
  scheduledDays: number;
  learningSteps: number;
  reps: number;
  lapses: number;
  state: number;
  lastReview?: string;
}

export interface SrsCardRecord {
  version: 1;
  word: string;
  enrolledAt: string;
  active: boolean;
  suspendedAt?: string;
  card: StoredFsrsCard;
}

export interface SrsReviewLogRecord {
  version: 1;
  id: string;
  word: string;
  rating: SrsRating;
  reviewedAt: string;
  previousDue: string;
  nextDue: string;
  scheduledDays: number;
  state: number;
}

export interface SrsSettings {
  version: 1;
  requestRetention: number;
  sessionSize: 5 | 10 | 20;
  group: SrsGroup;
  order: SrsOrder;
}

export const DEFAULT_SRS_SETTINGS: SrsSettings = { version: 1, requestRetention: 0.9, sessionSize: 10, group: 'all', order: 'due' };

export function normalizeSrsSettings(input: Partial<SrsSettings> | null | undefined): SrsSettings {
  const validGroup = input?.group === 'all' || input?.group === 'favorites' || input?.group === 'recent:7d' || input?.group === 'recent:30d' || (typeof input?.group === 'string' && input.group.startsWith('tag:') && input.group.length > 4);
  return {
    ...DEFAULT_SRS_SETTINGS,
    sessionSize: input?.sessionSize === 5 || input?.sessionSize === 20 ? input.sessionSize : 10,
    group: validGroup ? input!.group! : 'all',
    order: input?.order === 'recent' || input?.order === 'interest' ? input.order : 'due',
    requestRetention: typeof input?.requestRetention === 'number' && input.requestRetention >= 0.8 && input.requestRetention <= 0.97 ? input.requestRetention : 0.9,
  };
}

export function srsCardIsNew(card: SrsCardRecord): boolean {
  return card.card.reps === 0;
}

export function srsCardIsDue(card: SrsCardRecord, now = new Date()): boolean {
  return card.active && Date.parse(card.card.due) <= now.getTime();
}

export function reviewReason(card: SrsCardRecord, record: WordRecord, now = new Date()): string {
  if (srsCardIsNew(card)) return record.tags[0] ? `Nueva · ${record.tags[0]}` : 'Nueva para repasar';
  const days = Math.floor((now.getTime() - Date.parse(card.card.due)) / 86_400_000);
  if (days > 0) return `Atrasada ${days === 1 ? '1 día' : `${days} días`}`;
  return 'Vence hoy';
}

export function buildReviewQueue(cards: readonly SrsCardRecord[], records: readonly WordRecord[], settings: SrsSettings, now = new Date()): SrsCardRecord[] {
  const recordsByWord = new Map(records.map((record) => [record.word, record]));
  const eligible = cards.filter((card) => {
    if (!srsCardIsDue(card, now)) return false;
    const record = recordsByWord.get(card.word);
    if (!record || record.collectionStatus !== 'active') return false;
    if (settings.group === 'favorites') return record.favorite;
    if (settings.group === 'recent:7d' || settings.group === 'recent:30d') {
      const days = settings.group === 'recent:7d' ? 7 : 30;
      return Date.parse(record.firstSeenAt) >= now.getTime() - days * 86_400_000;
    }
    if (settings.group.startsWith('tag:')) return record.tags.includes(settings.group.slice(4));
    return true;
  });
  eligible.sort((left, right) => {
    const leftRecord = recordsByWord.get(left.word)!;
    const rightRecord = recordsByWord.get(right.word)!;
    if (settings.order === 'recent') return rightRecord.lastSeenAt.localeCompare(leftRecord.lastSeenAt);
    if (settings.order === 'interest') return rightRecord.interestScore - leftRecord.interestScore;
    if (srsCardIsNew(left) !== srsCardIsNew(right)) return srsCardIsNew(left) ? 1 : -1;
    return left.card.due.localeCompare(right.card.due);
  });
  return eligible.slice(0, settings.sessionSize);
}
