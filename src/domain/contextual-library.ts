import type { ContextualAudioRecord } from './contextual-audio';
import { contextualExplanationKey } from './contextual-audio';
import type { ContextualExplanation } from './contextual-explanation';

export type ContextualLibraryAudioFilter = 'all' | 'with-audio' | 'without-audio';
export type ContextualLibrarySort = 'recent' | 'most-played' | 'most-viewed' | 'last-viewed';

export interface ContextualExplanationActivity {
  version: 1;
  explanationKey: string;
  viewCount: number;
  audioPlayCount: number;
  lastViewedAt: string | null;
  lastPlayedAt: string | null;
}

export interface ContextualLibraryItem {
  explanation: ContextualExplanation;
  audio: ContextualAudioRecord | null;
  activity: ContextualExplanationActivity;
}

export function emptyContextualActivity(explanationKey: string): ContextualExplanationActivity {
  return { version: 1, explanationKey, viewCount: 0, audioPlayCount: 0, lastViewedAt: null, lastPlayedAt: null };
}

export function normalizeContextualActivity(input: Partial<ContextualExplanationActivity> | null | undefined, explanationKey: string): ContextualExplanationActivity {
  return {
    version: 1,
    explanationKey,
    viewCount: Math.max(0, Math.floor(Number(input?.viewCount) || 0)),
    audioPlayCount: Math.max(0, Math.floor(Number(input?.audioPlayCount) || 0)),
    lastViewedAt: typeof input?.lastViewedAt === 'string' && input.lastViewedAt ? input.lastViewedAt : null,
    lastPlayedAt: typeof input?.lastPlayedAt === 'string' && input.lastPlayedAt ? input.lastPlayedAt : null,
  };
}

export function buildContextualLibraryItems(explanations: readonly ContextualExplanation[], audioRecords: readonly ContextualAudioRecord[], activities: readonly ContextualExplanationActivity[]): ContextualLibraryItem[] {
  const audioByKey = new Map(audioRecords.filter((record) => [1, 2, 3].includes(record.version) && record.audio instanceof Blob && record.audio.size > 0).map((record) => [record.explanationKey, record]));
  const activityByKey = new Map(activities.map((activity) => [activity.explanationKey, activity]));
  return explanations.map((explanation) => {
    const key = contextualExplanationKey(explanation.fragment, explanation.targetWord);
    return { explanation, audio: audioByKey.get(key) ?? null, activity: normalizeContextualActivity(activityByKey.get(key), key) };
  });
}

export function queryContextualLibrary(items: readonly ContextualLibraryItem[], query: { search: string; audio: ContextualLibraryAudioFilter; sort: ContextualLibrarySort }): ContextualLibraryItem[] {
  const search = query.search.trim().toLocaleLowerCase();
  return items.filter((item) => {
    if (query.audio === 'with-audio' && !item.audio) return false;
    if (query.audio === 'without-audio' && item.audio) return false;
    if (!search) return true;
    const explanation = item.explanation;
    return [explanation.fragment, explanation.targetWord ?? '', explanation.naturalMeaningEs, explanation.explanationZh].some((value) => value.toLocaleLowerCase().includes(search));
  }).sort((left, right) => {
    const created = right.explanation.generation.generatedAt.localeCompare(left.explanation.generation.generatedAt);
    if (query.sort === 'most-played') return right.activity.audioPlayCount - left.activity.audioPlayCount || created;
    if (query.sort === 'most-viewed') return right.activity.viewCount - left.activity.viewCount || created;
    if (query.sort === 'last-viewed') return (right.activity.lastViewedAt ?? '').localeCompare(left.activity.lastViewedAt ?? '') || created;
    return created;
  });
}
