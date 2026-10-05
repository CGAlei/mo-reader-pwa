import type { ContextualExplanation } from './contextual-explanation';
import type { AiSettings, ElevenLabsProfile } from './enrichment';

export const CONTEXTUAL_AUDIO_VERSION = 3;

export interface ContextualAudioRecord {
  version: 1 | 2 | 3;
  explanationKey: string;
  signature: string;
  text: string;
  audio: Blob;
  generation: {
    provider: 'elevenlabs' | 'azure-speech';
    model: string;
    voiceId: string;
    voiceName: string;
    profile?: ElevenLabsProfile;
    stability?: number;
    similarity?: number;
    generatedAt: string;
    mimeType: string;
    characterCount: number;
  };
}

export function contextualExplanationKey(fragment: string, targetWord: string | null): string {
  return `${fragment.trim()}\u0000${targetWord?.trim() ?? ''}`;
}

export function contextualAudioText(explanation: ContextualExplanation): string {
  return `原句：${explanation.fragment.trim()}\n\n讲解：${explanation.explanationZh.trim()}`;
}

export function contextualAudioSignature(explanation: ContextualExplanation, settings: AiSettings): string {
  return JSON.stringify({
    narrationVersion: CONTEXTUAL_AUDIO_VERSION,
    text: contextualAudioText(explanation),
    voiceId: settings.elevenLabsVoiceId.trim(),
    model: settings.elevenLabsModel,
    profile: settings.elevenLabsProfile,
    stability: settings.elevenLabsStability,
    similarity: settings.elevenLabsSimilarity,
    azureRegion: settings.azureRegion.trim(),
    azureVoice: settings.azureVoice,
    azureStyle: settings.azureStyle,
    azureSpeed: settings.azureSpeed,
  });
}

export function contextualAudioMatches(record: ContextualAudioRecord, explanation: ContextualExplanation, settings: AiSettings): boolean {
  return record.version === CONTEXTUAL_AUDIO_VERSION
    && record.explanationKey === contextualExplanationKey(explanation.fragment, explanation.targetWord)
    && record.signature === contextualAudioSignature(explanation, settings)
    && record.audio instanceof Blob
    && record.audio.size > 0;
}

/** A saved audio remains playable after backup import, even when the device uses another voice. */
export function contextualAudioIsUsable(record: ContextualAudioRecord, explanation: ContextualExplanation): boolean {
  return ([1, 2, CONTEXTUAL_AUDIO_VERSION] as number[]).includes(record.version)
    && record.explanationKey === contextualExplanationKey(explanation.fragment, explanation.targetWord)
    && record.audio instanceof Blob
    && record.audio.size > 0;
}
