import { describe, expect, it } from 'vitest';
import { CONTEXTUAL_AUDIO_VERSION, contextualAudioMatches, contextualAudioSignature, contextualAudioText, contextualExplanationKey, type ContextualAudioRecord } from '../src/domain/contextual-audio';
import type { ContextualExplanation } from '../src/domain/contextual-explanation';
import { DEFAULT_AI_SETTINGS } from '../src/domain/enrichment';

const explanation: ContextualExplanation = {
  version: 1,
  fragment: '我们需要重新考虑这个问题。',
  targetWord: null,
  naturalMeaningEs: 'Necesitamos reconsiderar este asunto.',
  explanationZh: '这里强调的不是简单地再想一次，而是带着新的角度重新审视整个问题。',
  stableVsContextEs: '重新表示 repetición y el contexto aporta revisión crítica.',
  connections: [{ expression: '重新考虑', explanationEs: 'Volver a considerar.' }],
  contrasts: [{ alternative: '再想想', differenceEs: 'Es más coloquial.' }],
  targetAnalysis: null,
  generation: { provider: 'openrouter', model: 'qwen/qwen3.8-flash', promptVersion: 2, generatedAt: '2026-09-30T00:00:00.000Z' },
};

describe('contextual audio identity', () => {
  it('introduces the original fragment before the explanation', () => {
    expect(contextualAudioText(explanation)).toBe(`原句：${explanation.fragment}\n\n讲解：${explanation.explanationZh}`);
  });

  it('reuses audio only when text, voice and interpretation still match', () => {
    const record: ContextualAudioRecord = {
      version: CONTEXTUAL_AUDIO_VERSION,
      explanationKey: contextualExplanationKey(explanation.fragment, explanation.targetWord),
      signature: contextualAudioSignature(explanation, DEFAULT_AI_SETTINGS),
      text: contextualAudioText(explanation),
      audio: new Blob(['audio'], { type: 'audio/mpeg' }),
      generation: { provider: 'elevenlabs', model: 'eleven_v4', voiceId: 'voice-1', voiceName: 'Ryan', profile: 'teacher', stability: 0.45, similarity: 0.8, generatedAt: '2026-09-30T00:01:00.000Z', mimeType: 'audio/mpeg', characterCount: 34 },
    };
    const configured = { ...DEFAULT_AI_SETTINGS, elevenLabsVoiceId: 'voice-1', elevenLabsVoiceName: 'Ryan' };
    record.signature = contextualAudioSignature(explanation, configured);
    expect(contextualAudioMatches(record, explanation, configured)).toBe(true);
    expect(contextualAudioMatches(record, explanation, { ...configured, elevenLabsProfile: 'expressive' })).toBe(false);
  });
});
