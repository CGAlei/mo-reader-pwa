import { describe, expect, it } from 'vitest';
import { buildWordAudioGroups } from '../src/domain/word-audio';
import type { CollocationItem } from '../src/domain/collocation';
import type { TutorExplanationRecord } from '../src/domain/tutor';

const collocation = (id: string, text: string): CollocationItem => ({ id, text, pinyin: 'pīnyīn', translation: 'trad', category: 'communication' });

const tutor = (id: string, targetWord: string, hasAudio: boolean): TutorExplanationRecord => ({
  version: 1, id, targetWord, targetPinyin: 'x', comparisonWords: ['对比'], explanationZh: '讲解', huamianZh: '画面', generatedAt: '2026-11-01T00:00:00.000Z', hasAudio,
});

describe('grupos de audio de una palabra', () => {
  it('construye los tres grupos y marca disponibilidad', () => {
    const groups = buildWordAudioGroups({
      word: '学习',
      insightDetail: 'xuéxí',
      hasInsightAudio: true,
      collocations: [collocation('学习\u0000学习汉语', '学习汉语'), collocation('学习\u0000学习语言', '学习语言')],
      collocationAudioKeys: new Set(['学习\u0000学习汉语']),
      tutorExplanations: [tutor('学习\u0000练习', '学习', true)],
      tutorAudioKeys: new Set(),
    });
    expect(groups.map((group) => group.type)).toEqual(['insight', 'collocation', 'tutor']);
    expect(groups[0].available).toBe(true);
    expect(groups[0].items).toHaveLength(1);
    expect(groups[0].items[0]).toMatchObject({ type: 'insight', key: '学习', detail: 'xuéxí' });
    // Solo la combinación con audio aparece.
    expect(groups[1].items.map((item) => item.text)).toEqual(['学习汉语']);
    expect(groups[2].available).toBe(true);
    expect(groups[2].items[0]).toMatchObject({ type: 'tutor', key: '学习\u0000练习' });
  });

  it('deja los grupos sin audio como no disponibles', () => {
    const groups = buildWordAudioGroups({
      word: '工作',
      hasInsightAudio: false,
      collocations: [collocation('工作\u0000工作台', '工作台')],
      collocationAudioKeys: new Set(),
      tutorExplanations: [],
      tutorAudioKeys: new Set(),
    });
    expect(groups.every((group) => group.available === false)).toBe(true);
    expect(groups.every((group) => group.items.length === 0)).toBe(true);
  });

  it('considera el audio del tutor por flag o por clave', () => {
    const byKey = buildWordAudioGroups({
      word: '支配',
      hasInsightAudio: false,
      collocations: [],
      collocationAudioKeys: new Set(),
      tutorExplanations: [tutor('支配\u0000掌控', '支配', false)],
      tutorAudioKeys: new Set(['支配\u0000掌控']),
    });
    expect(byKey[2].items).toHaveLength(1);
  });
});