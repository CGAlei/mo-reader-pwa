import type { CollocationItem } from './collocation';
import type { TutorExplanationRecord } from './tutor';

export type WordAudioType = 'insight' | 'collocation' | 'tutor';

export interface WordAudioItem {
  id: string;
  type: WordAudioType;
  key: string;
  text: string;
  detail: string;
}

export interface WordAudioGroup {
  type: WordAudioType;
  label: string;
  available: boolean;
  items: WordAudioItem[];
}

export const WORD_AUDIO_GROUP_LABELS: Record<WordAudioType, string> = {
  insight: 'Definición',
  collocation: 'Combinaciones',
  tutor: 'Tutor',
};

export interface BuildWordAudioGroupsInput {
  word: string;
  insightDetail?: string;
  hasInsightAudio: boolean;
  collocations: readonly CollocationItem[];
  collocationAudioKeys: ReadonlySet<string>;
  tutorExplanations: readonly TutorExplanationRecord[];
  tutorAudioKeys: ReadonlySet<string>;
}

// Construye los tres grupos de audio de una palabra para la hoja "Escuchar".
// Solo se listan ítems cuyo audio existe; un grupo sin ítems queda disponible:false.
export function buildWordAudioGroups(input: BuildWordAudioGroupsInput): WordAudioGroup[] {
  const word = input.word.trim();
  const insightItems: WordAudioItem[] = input.hasInsightAudio
    ? [{ id: `insight:${word}`, type: 'insight', key: word, text: word, detail: input.insightDetail?.trim() ?? '' }]
    : [];

  const collocationItems: WordAudioItem[] = input.collocations
    .filter((item) => input.collocationAudioKeys.has(item.id))
    .map((item) => ({ id: `collocation:${item.id}`, type: 'collocation', key: item.id, text: item.text, detail: item.pinyin }));

  const tutorItems: WordAudioItem[] = input.tutorExplanations
    .filter((record) => record.hasAudio || input.tutorAudioKeys.has(record.id))
    .map((record) => ({
      id: `tutor:${record.id}`,
      type: 'tutor',
      key: record.id,
      text: record.targetWord,
      detail: record.comparisonWords.join(' · '),
    }));

  return [
    { type: 'insight', label: WORD_AUDIO_GROUP_LABELS.insight, available: insightItems.length > 0, items: insightItems },
    { type: 'collocation', label: WORD_AUDIO_GROUP_LABELS.collocation, available: collocationItems.length > 0, items: collocationItems },
    { type: 'tutor', label: WORD_AUDIO_GROUP_LABELS.tutor, available: tutorItems.length > 0, items: tutorItems },
  ];
}