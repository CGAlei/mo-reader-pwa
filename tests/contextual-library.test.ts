import { describe, expect, it } from 'vitest';
import type { ContextualAudioRecord } from '../src/domain/contextual-audio';
import type { ContextualExplanation } from '../src/domain/contextual-explanation';
import { buildContextualLibraryItems, queryContextualLibrary, type ContextualExplanationActivity } from '../src/domain/contextual-library';

function explanation(fragment: string, naturalMeaningEs: string, generatedAt: string): ContextualExplanation {
  return { version: 1, fragment, targetWord: null, naturalMeaningEs, explanationZh: `这是关于${fragment}的中文讲解内容，帮助学习者理解句子内部的意义连接和真实语境。`, stableVsContextEs: 'Contexto.', connections: [{ expression: fragment, explanationEs: 'Conexión.' }], contrasts: [{ alternative: '替代', differenceEs: 'Diferencia.' }], targetAnalysis: null, generation: { provider: 'openrouter', model: 'qwen', promptVersion: 2, generatedAt } };
}

const older = explanation('旧句子', 'Sentido anterior', '2026-09-01T00:00:00.000Z');
const newer = explanation('新句子', 'Sentido nuevo', '2026-09-02T00:00:00.000Z');
const audio: ContextualAudioRecord = { version: 2, explanationKey: '旧句子\u0000', signature: '{}', text: '原句：旧句子\n\n讲解：说明', audio: new Blob(['audio']), generation: { provider: 'elevenlabs', model: 'eleven_v4', voiceId: 'voice', voiceName: 'Ryan', profile: 'teacher', stability: 0.45, similarity: 0.8, generatedAt: '2026-09-03T00:00:00.000Z', mimeType: 'audio/mpeg', characterCount: 18 } };
const activity: ContextualExplanationActivity = { version: 1, explanationKey: '旧句子\u0000', viewCount: 4, audioPlayCount: 7, lastViewedAt: '2026-09-04T00:00:00.000Z', lastPlayedAt: '2026-09-04T00:00:00.000Z' };

describe('contextual explanation library', () => {
  const items = buildContextualLibraryItems([older, newer], [audio], [activity]);

  it('joins self-contained audio and activity without losing explanations', () => {
    expect(items).toHaveLength(2);
    expect(items.find((item) => item.explanation.fragment === '旧句子')).toMatchObject({ audio: { version: 2 }, activity: { viewCount: 4, audioPlayCount: 7 } });
    expect(items.find((item) => item.explanation.fragment === '新句子')).toMatchObject({ audio: null, activity: { viewCount: 0, audioPlayCount: 0 } });
  });

  it('searches Chinese and Spanish and filters by audio', () => {
    expect(queryContextualLibrary(items, { search: 'nuevo', audio: 'all', sort: 'recent' }).map((item) => item.explanation.fragment)).toEqual(['新句子']);
    expect(queryContextualLibrary(items, { search: '旧', audio: 'with-audio', sort: 'recent' }).map((item) => item.explanation.fragment)).toEqual(['旧句子']);
    expect(queryContextualLibrary(items, { search: '', audio: 'without-audio', sort: 'recent' }).map((item) => item.explanation.fragment)).toEqual(['新句子']);
  });

  it('orders by creation, plays, views and last consultation', () => {
    expect(queryContextualLibrary(items, { search: '', audio: 'all', sort: 'recent' })[0].explanation.fragment).toBe('新句子');
    expect(queryContextualLibrary(items, { search: '', audio: 'all', sort: 'most-played' })[0].explanation.fragment).toBe('旧句子');
    expect(queryContextualLibrary(items, { search: '', audio: 'all', sort: 'most-viewed' })[0].explanation.fragment).toBe('旧句子');
    expect(queryContextualLibrary(items, { search: '', audio: 'all', sort: 'last-viewed' })[0].explanation.fragment).toBe('旧句子');
  });
});
