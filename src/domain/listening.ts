import type { WordPartOfSpeech, WordRecord } from './enrichment';
import { listeningSimilarity } from './listening-relations';
import { periodStart, pinyinSearchAliases, type SortDirection, type WordPeriod } from './word-collection';

export type ListeningGroup = 'all' | 'favorites' | 'archived' | `tag:${string}` | `pos:${WordPartOfSpeech}`;
export type ListeningOrder = 'recent' | 'interest' | 'least-played' | 'pinyin' | 'random' | 'adaptive';
export type ListeningSessionStatus = 'active' | 'paused' | 'completed' | 'stopped' | 'timer';
export type ListeningExposureCause = 'completed' | 'manual-skip' | 'interruption' | 'decode-error' | 'session-stop';
export type ListeningRecommendationGroup = 'reencounter' | 'reinforcement' | 'interest' | 'exploration';

export interface ListeningExposureEvent {
  version: 1;
  id: string;
  word: string;
  sessionId?: string;
  sourceSessionId?: string;
  startedAt: string;
  endedAt: string;
  listenedMs: number;
  durationMs: number;
  completionRatio: number;
  cause: ListeningExposureCause;
  recommendationReason?: string;
  coveredRanges?: Array<[number, number]>;
}

export interface ListeningExposureSummary {
  word: string;
  exposureCount: number;
  completedCount: number;
  totalListenedMs: number;
  lastCompletedAt?: string;
  lastPlayedAt?: string;
  lastCause?: ListeningExposureCause;
  lastCompletionRatio: number;
  scheduleStep: number;
  nextDueAt?: string;
}

export interface ListeningQueueItem {
  record: WordRecord;
  group: ListeningRecommendationGroup;
  reason: string;
  score: number;
}

export interface ListeningSettings {
  version: 1;
  group: ListeningGroup;
  period: WordPeriod;
  order: ListeningOrder;
  direction: SortDirection;
  sessionSize: 10 | 20 | 35 | 0;
  timerMinutes: 0 | 10 | 20 | 30 | 45;
}

export interface ListeningSessionRecord {
  version: 1;
  id: string;
  words: string[];
  currentIndex: number;
  currentTime: number;
  playedWords: string[];
  settings: ListeningSettings;
  startedAt: string;
  updatedAt: string;
  timerEndsAt?: string;
  endedAt?: string;
  status: ListeningSessionStatus;
  queueSeed?: string;
  policyVersion?: number;
  recommendationReasons?: Record<string, string>;
  sourceSessionId?: string;
  sourceSessionName?: string;
}

export interface ListeningData {
  version: 3;
  settings: ListeningSettings;
  current: ListeningSessionRecord | null;
  sessionPreview: ListeningSessionRecord | null;
  history: ListeningSessionRecord[];
  exposureEvents: ListeningExposureEvent[];
}

export const DEFAULT_LISTENING_SETTINGS: ListeningSettings = {
  version: 1,
  group: 'all',
  period: '30d',
  order: 'recent',
  direction: 'desc',
  sessionSize: 20,
  timerMinutes: 30,
};

export function mergeCoverageRanges(ranges: readonly [number, number][]): Array<[number, number]> {
  const sorted = ranges
    .map(([start, end]) => [Math.max(0, Math.min(start, end)), Math.max(0, Math.max(start, end))] as [number, number])
    .filter(([start, end]) => Number.isFinite(start) && Number.isFinite(end) && end > start)
    .sort((left, right) => left[0] - right[0]);
  const merged: Array<[number, number]> = [];
  for (const range of sorted) {
    const previous = merged.at(-1);
    if (!previous || range[0] > previous[1] + 0.15) merged.push([...range]);
    else previous[1] = Math.max(previous[1], range[1]);
  }
  return merged;
}

export function coverageRatio(ranges: readonly [number, number][], durationMs: number): number {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return 0;
  const coveredSeconds = mergeCoverageRanges(ranges).reduce((total, [start, end]) => total + end - start, 0);
  return Math.max(0, Math.min(1, coveredSeconds * 1_000 / durationMs));
}

function seededRank(seed: string, word: string): number {
  let hash = 2166136261;
  for (const character of `${seed}:${word}`) {
    hash ^= character.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

const EXPOSURE_INTERVAL_DAYS = [1, 3, 7, 14] as const;
const GROUP_SHARES: Record<ListeningRecommendationGroup, number> = { reencounter: 0.35, reinforcement: 0.2, interest: 0.25, exploration: 0.2 };
const GROUPS: ListeningRecommendationGroup[] = ['reencounter', 'reinforcement', 'interest', 'exploration'];
const POLICY_VERSION = 2;
const MMR_CANDIDATE_WINDOW = 48;

function cooldownUntil(summary: ListeningExposureSummary | undefined): number {
  if (!summary?.lastPlayedAt || summary.lastCompletionRatio >= 0.8) return 0;
  const delay = summary.lastCause === 'decode-error' ? 24 * 60 * 60_000
    : summary.lastCause === 'manual-skip' ? 30 * 60_000
      : 10 * 60_000;
  return Date.parse(summary.lastPlayedAt) + delay;
}

export function listeningAvailableAt(summary: ListeningExposureSummary | undefined): number {
  if (!summary) return 0;
  const scheduled = summary.nextDueAt ? Date.parse(summary.nextDueAt) : 0;
  return Math.max(Number.isFinite(scheduled) ? scheduled : 0, cooldownUntil(summary));
}

function recommendationGroup(record: WordRecord, summary: ListeningExposureSummary | undefined, now: Date): ListeningRecommendationGroup {
  if (summary?.nextDueAt && Date.parse(summary.nextDueAt) <= now.getTime()) return 'reencounter';
  if (summary && summary.lastCompletionRatio >= 0.2 && summary.lastCompletionRatio < 0.8) return 'reinforcement';
  if (record.favorite || record.longPressCount > 0) return 'interest';
  return 'exploration';
}

function baseRelevance(record: WordRecord, summary: ListeningExposureSummary | undefined, group: ListeningRecommendationGroup, now: Date, maximumInterest: number): number {
  if (group === 'reencounter') {
    const overdueDays = summary?.nextDueAt ? Math.max(0, now.getTime() - Date.parse(summary.nextDueAt)) / 86_400_000 : 0;
    return Math.min(1, 0.78 + overdueDays * 0.04);
  }
  if (group === 'reinforcement') return 0.58 + (summary?.lastCompletionRatio ?? 0) * 0.22;
  if (group === 'interest') {
    const interest = maximumInterest > 0 ? Math.log1p(record.interestScore) / Math.log1p(maximumInterest) : 0;
    return Math.min(1, 0.48 + (record.favorite ? 0.2 : 0) + interest * 0.22);
  }
  return Math.max(0.25, 0.56 - (summary?.exposureCount ?? 0) * 0.04);
}

function allocateQuotas(groups: Map<ListeningRecommendationGroup, ListeningQueueItem[]>, targetSize: number): Map<ListeningRecommendationGroup, number> {
  const quotas = new Map<ListeningRecommendationGroup, number>();
  for (const group of GROUPS) quotas.set(group, Math.min(groups.get(group)?.length ?? 0, Math.floor(targetSize * GROUP_SHARES[group])));
  let remaining = targetSize - [...quotas.values()].reduce((sum, value) => sum + value, 0);
  while (remaining > 0) {
    const available = GROUPS.filter((group) => (quotas.get(group) ?? 0) < (groups.get(group)?.length ?? 0));
    if (!available.length) break;
    available.sort((left, right) => {
      const leftDeficit = targetSize * GROUP_SHARES[left] - (quotas.get(left) ?? 0);
      const rightDeficit = targetSize * GROUP_SHARES[right] - (quotas.get(right) ?? 0);
      return rightDeficit - leftDeficit || GROUPS.indexOf(left) - GROUPS.indexOf(right);
    });
    const selected = available[0];
    quotas.set(selected, (quotas.get(selected) ?? 0) + 1);
    remaining -= 1;
  }
  return quotas;
}

function recentNeighborPairs(history: readonly ListeningSessionRecord[], events: readonly ListeningExposureEvent[]): Set<string> {
  const pairs = new Set<string>();
  const bySession = new Map<string, ListeningExposureEvent[]>();
  for (const event of events.slice(-1_000)) {
    if (!event.sessionId) continue;
    const current = bySession.get(event.sessionId) ?? [];
    current.push(event);
    bySession.set(event.sessionId, current);
  }
  for (const sessionEvents of [...bySession.values()].slice(-8)) {
    const ordered = [...sessionEvents].sort((left, right) => left.endedAt.localeCompare(right.endedAt));
    for (let index = 1; index < ordered.length; index += 1) pairs.add([ordered[index - 1].word, ordered[index].word].sort().join('\u0000'));
  }
  if (pairs.size) return pairs;
  for (const session of history.slice(0, 8)) {
    for (let index = 1; index < session.playedWords.length; index += 1) {
      const pair = [session.playedWords[index - 1], session.playedWords[index]].sort().join('\u0000');
      pairs.add(pair);
    }
  }
  return pairs;
}

function chooseWithMmr(
  candidates: ListeningQueueItem[],
  selected: ListeningQueueItem[],
  seed: string,
  oldPairs: Set<string>,
  similarityCache: Map<string, number>,
): ListeningQueueItem {
  const last = selected.at(-1)?.record.word;
  let winner = candidates[0];
  let winnerScore = Number.NEGATIVE_INFINITY;
  for (const item of candidates.slice(0, MMR_CANDIDATE_WINDOW)) {
    let redundancy = 0;
    for (const chosen of selected) {
      const pair = [item.record.word, chosen.record.word].sort().join('\u0000');
      let similarity = similarityCache.get(pair);
      if (similarity === undefined) {
        similarity = listeningSimilarity(item.record, chosen.record).overall;
        similarityCache.set(pair, similarity);
      }
      redundancy = Math.max(redundancy, similarity);
    }
    const oldNeighbor = last && oldPairs.has([last, item.record.word].sort().join('\u0000')) ? 0.12 : 0;
    const jitter = seededRank(seed, item.record.word) / 0xffffffff * 0.025;
    const score = item.score * 0.68 - redundancy * 0.32 - oldNeighbor + jitter;
    if (score > winnerScore || score === winnerScore && item.record.word.localeCompare(winner.record.word) < 0) {
      winner = item;
      winnerScore = score;
    }
  }
  return winner;
}

export function buildAdaptiveListeningPlan(
  records: readonly WordRecord[],
  settings: ListeningSettings,
  seed: string,
  now: Date,
  exposureEvents: readonly ListeningExposureEvent[] = [],
  history: readonly ListeningSessionRecord[] = [],
  includeResting = false,
): ListeningQueueItem[] {
  const since = periodStart(settings.period, now);
  const summaries = buildExposureSummaries(exposureEvents);
  const candidates = records.filter((record) => {
    if (!record.hasAudio) return false;
    if (settings.group === 'archived') {
      if (record.collectionStatus !== 'archived') return false;
    } else if (record.collectionStatus !== 'active') return false;
    if (since !== null && Date.parse(record.lastSeenAt) < since) return false;
    if (settings.group === 'favorites' && !record.favorite) return false;
    if (settings.group.startsWith('tag:') && !record.tags.includes(settings.group.slice(4))) return false;
    if (settings.group.startsWith('pos:') && !record.partOfSpeech.includes(settings.group.slice(4) as WordPartOfSpeech)) return false;
    const summary = summaries.get(record.word);
    return includeResting || listeningAvailableAt(summary) <= now.getTime();
  });
  const maximumInterest = Math.max(0, ...candidates.map((record) => record.interestScore));
  const grouped = new Map<ListeningRecommendationGroup, ListeningQueueItem[]>(GROUPS.map((group) => [group, []]));
  for (const record of candidates) {
    const summary = summaries.get(record.word);
    const resting = listeningAvailableAt(summary) > now.getTime();
    const group = resting ? 'exploration' : recommendationGroup(record, summary, now);
    const reasons: Record<ListeningRecommendationGroup, string> = {
      reencounter: 'Reencuentro auditivo pendiente', reinforcement: 'Exposición anterior incompleta',
      interest: record.favorite ? 'Favorita con audio' : 'Interés explícito', exploration: summary ? 'Poco expuesta' : 'Nueva para escuchar',
    };
    grouped.get(group)!.push({ record, group, reason: resting ? 'Descanso omitido manualmente' : reasons[group], score: resting ? 0.2 : baseRelevance(record, summary, group, now, maximumInterest) });
  }
  for (const group of GROUPS) {
    grouped.get(group)!.sort((left, right) => right.score - left.score || seededRank(seed, left.record.word) - seededRank(seed, right.record.word));
  }
  const targetSize = settings.sessionSize === 0 ? candidates.length : Math.min(settings.sessionSize, candidates.length);
  const quotas = allocateQuotas(grouped, targetSize);
  const selected: ListeningQueueItem[] = [];
  const oldPairs = recentNeighborPairs(history, exposureEvents);
  const similarityCache = new Map<string, number>();
  const pickedByGroup = new Map<ListeningRecommendationGroup, number>(GROUPS.map((group) => [group, 0]));
  while (selected.length < targetSize) {
    const availableGroups = GROUPS.filter((group) => (pickedByGroup.get(group) ?? 0) < (quotas.get(group) ?? 0) && (grouped.get(group)?.length ?? 0) > 0);
    if (!availableGroups.length) break;
    availableGroups.sort((left, right) => {
      const leftProgress = (pickedByGroup.get(left) ?? 0) / Math.max(1, quotas.get(left) ?? 0);
      const rightProgress = (pickedByGroup.get(right) ?? 0) / Math.max(1, quotas.get(right) ?? 0);
      return leftProgress - rightProgress || seededRank(seed, left) - seededRank(seed, right);
    });
    const group = availableGroups[0];
    const pool = grouped.get(group)!;
    const chosen = chooseWithMmr(pool, selected, seed, oldPairs, similarityCache);
    selected.push(chosen);
    pool.splice(pool.indexOf(chosen), 1);
    pickedByGroup.set(group, (pickedByGroup.get(group) ?? 0) + 1);
  }
  return selected;
}

export function buildListeningQueue(
  records: readonly WordRecord[],
  settings: ListeningSettings,
  seed = `${new Date().toISOString().slice(0, 10)}:0`,
  now = new Date(),
  exposureEvents: readonly ListeningExposureEvent[] = [],
  history: readonly ListeningSessionRecord[] = [],
): WordRecord[] {
  const since = periodStart(settings.period, now);
  const filtered = records.filter((record) => {
    if (!record.hasAudio) return false;
    if (settings.group === 'archived') {
      if (record.collectionStatus !== 'archived') return false;
    } else if (record.collectionStatus !== 'active') return false;
    if (since !== null && Date.parse(record.lastSeenAt) < since) return false;
    if (settings.group === 'favorites' && !record.favorite) return false;
    if (settings.group.startsWith('tag:') && !record.tags.includes(settings.group.slice(4))) return false;
    if (settings.group.startsWith('pos:') && !record.partOfSpeech.includes(settings.group.slice(4) as WordPartOfSpeech)) return false;
    return true;
  });

  const multiplier = settings.direction === 'asc' ? 1 : -1;
  filtered.sort((left, right) => {
    let comparison = 0;
    if (settings.order === 'interest') comparison = left.interestScore - right.interestScore;
    else if (settings.order === 'least-played') comparison = left.audioPlayCount - right.audioPlayCount;
    else if (settings.order === 'pinyin') comparison = pinyinSearchAliases(left.pinyin)[0].localeCompare(pinyinSearchAliases(right.pinyin)[0]);
    else if (settings.order === 'random') comparison = seededRank(seed, left.word) - seededRank(seed, right.word);
    else comparison = left.lastSeenAt.localeCompare(right.lastSeenAt);
    return comparison * multiplier || left.word.localeCompare(right.word);
  });

  return settings.order === 'adaptive'
    ? buildAdaptiveListeningPlan(records, settings, seed, now, exposureEvents, history).map((item) => item.record)
    : settings.sessionSize === 0 ? filtered : filtered.slice(0, settings.sessionSize);
}

export function buildSessionListeningQueue(
  sessionWords: readonly string[],
  records: readonly WordRecord[],
): WordRecord[] {
  const eligible = new Map(records
    .filter((record) => record.collectionStatus === 'active' && record.hasAudio)
    .map((record) => [record.word.trim(), record]));
  const seen = new Set<string>();
  const queue: WordRecord[] = [];
  for (const rawWord of sessionWords) {
    const word = rawWord.trim();
    if (!word || seen.has(word)) continue;
    const record = eligible.get(word);
    if (!record) continue;
    seen.add(word);
    queue.push(record);
  }
  return queue;
}

export function buildExposureSummaries(events: readonly ListeningExposureEvent[]): Map<string, ListeningExposureSummary> {
  const summaries = new Map<string, ListeningExposureSummary>();
  const qualifiedDays = new Map<string, Map<string, string>>();
  const coverageByDay = new Map<string, { ranges: Array<[number, number]>; durationMs: number; endedAt: string }>();
  for (const event of events) {
    const current = summaries.get(event.word) ?? { word: event.word, exposureCount: 0, completedCount: 0, totalListenedMs: 0, lastCompletionRatio: 0, scheduleStep: 0 };
    current.exposureCount += 1;
    current.totalListenedMs += Math.max(0, event.listenedMs);
    if (!current.lastPlayedAt || event.endedAt >= current.lastPlayedAt) {
      current.lastPlayedAt = event.endedAt;
      current.lastCause = event.cause;
      current.lastCompletionRatio = event.completionRatio;
    }
    const day = event.endedAt.slice(0, 10);
    if (event.coveredRanges?.length) {
      const key = `${event.word}\u0000${day}`;
      const aggregate = coverageByDay.get(key) ?? { ranges: [], durationMs: event.durationMs, endedAt: event.endedAt };
      aggregate.ranges = mergeCoverageRanges([...aggregate.ranges, ...event.coveredRanges]);
      aggregate.durationMs = Math.max(aggregate.durationMs, event.durationMs);
      aggregate.endedAt = aggregate.endedAt > event.endedAt ? aggregate.endedAt : event.endedAt;
      coverageByDay.set(key, aggregate);
    } else if (event.completionRatio >= 0.8) {
      const days = qualifiedDays.get(event.word) ?? new Map<string, string>();
      days.set(day, event.endedAt);
      qualifiedDays.set(event.word, days);
    }
    if (event.completionRatio >= 0.8) {
      current.completedCount += 1;
    }
    summaries.set(event.word, current);
  }
  for (const [key, aggregate] of coverageByDay) {
    if (coverageRatio(aggregate.ranges, aggregate.durationMs) < 0.8) continue;
    const [word, day] = key.split('\u0000');
    const days = qualifiedDays.get(word) ?? new Map<string, string>();
    days.set(day, aggregate.endedAt);
    qualifiedDays.set(word, days);
  }
  for (const [word, summary] of summaries) {
    const days = qualifiedDays.get(word);
    if (!days?.size) continue;
    summary.scheduleStep = Math.min(days.size, EXPOSURE_INTERVAL_DAYS.length);
    summary.lastCompletedAt = [...days.values()].sort().at(-1);
    summary.nextDueAt = new Date(Date.parse(summary.lastCompletedAt!) + EXPOSURE_INTERVAL_DAYS[summary.scheduleStep - 1] * 86_400_000).toISOString();
  }
  return summaries;
}

export function isExposureDue(summary: ListeningExposureSummary | undefined, now = new Date()): boolean {
  return Boolean(summary?.nextDueAt && Date.parse(summary.nextDueAt) <= now.getTime());
}

export function normalizeListeningSettings(input: Partial<ListeningSettings> | null | undefined): ListeningSettings {
  const requestedGroup = typeof input?.group === 'string' ? input.group : '';
  const group = ['all', 'favorites', 'archived'].includes(requestedGroup)
    || requestedGroup.startsWith('tag:') && requestedGroup.length > 4
    || requestedGroup.startsWith('pos:') && requestedGroup.length > 4
    ? requestedGroup as ListeningGroup
    : DEFAULT_LISTENING_SETTINGS.group;
  const period = ['today', '7d', '30d', '90d', 'all'].includes(String(input?.period)) ? input!.period! : DEFAULT_LISTENING_SETTINGS.period;
  const order = ['recent', 'interest', 'least-played', 'pinyin', 'random', 'adaptive'].includes(String(input?.order)) ? input!.order! : DEFAULT_LISTENING_SETTINGS.order;
  const direction = input?.direction === 'asc' ? 'asc' : 'desc';
  const sessionSize = [0, 10, 20, 35].includes(Number(input?.sessionSize)) ? input!.sessionSize! : DEFAULT_LISTENING_SETTINGS.sessionSize;
  const timerMinutes = [0, 10, 20, 30, 45].includes(Number(input?.timerMinutes)) ? input!.timerMinutes! : DEFAULT_LISTENING_SETTINGS.timerMinutes;
  return { version: 1, group, period, order, direction, sessionSize, timerMinutes };
}

export function normalizeListeningSession(input: ListeningSessionRecord): ListeningSessionRecord {
  const words = Array.isArray(input.words) ? input.words.filter((word) => typeof word === 'string' && word.trim()).map((word) => word.trim()) : [];
  const currentIndex = Math.max(0, Math.min(words.length ? words.length - 1 : 0, Number.isFinite(input.currentIndex) ? Math.floor(input.currentIndex) : 0));
  const statuses: ListeningSessionStatus[] = ['active', 'paused', 'completed', 'stopped', 'timer'];
  return {
    version: 1,
    id: typeof input.id === 'string' && input.id ? input.id : crypto.randomUUID(),
    words,
    currentIndex,
    currentTime: Number.isFinite(input.currentTime) ? Math.max(0, input.currentTime) : 0,
    playedWords: Array.isArray(input.playedWords) ? [...new Set(input.playedWords.filter((word) => words.includes(word)))] : [],
    settings: normalizeListeningSettings(input.settings),
    startedAt: input.startedAt || new Date(0).toISOString(),
    updatedAt: input.updatedAt || input.startedAt || new Date(0).toISOString(),
    timerEndsAt: input.timerEndsAt && Number.isFinite(Date.parse(input.timerEndsAt)) ? input.timerEndsAt : undefined,
    endedAt: input.endedAt,
    status: statuses.includes(input.status) ? input.status : 'paused',
    queueSeed: typeof input.queueSeed === 'string' ? input.queueSeed : undefined,
    policyVersion: Number.isFinite(input.policyVersion) ? input.policyVersion : undefined,
    recommendationReasons: input.recommendationReasons && typeof input.recommendationReasons === 'object' ? input.recommendationReasons : undefined,
    sourceSessionId: typeof input.sourceSessionId === 'string' && input.sourceSessionId ? input.sourceSessionId : undefined,
    sourceSessionName: typeof input.sourceSessionName === 'string' && input.sourceSessionName ? input.sourceSessionName : undefined,
  };
}

export { POLICY_VERSION as LISTENING_POLICY_VERSION };
