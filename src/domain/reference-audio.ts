import { isRecord, nonEmptyString } from './guards';
import { normalizeSentenceText } from './sentence-units';
import { stableHash } from './stable-hash';

export const REFERENCE_AUDIO_VERSION = 1;
export const REFERENCE_AUDIO_FOLDER = 'reference-audio';

export type ReferenceAudioProvider = 'elevenlabs' | 'azure-speech';

export interface ReferenceAudioRecord {
  version: 1;
  key: string;
  sentenceId: string;
  text: string;
  audio: Blob;
  provider: ReferenceAudioProvider;
  voice: string;
  model: string;
  mimeType: string;
  bytes: number;
  durationSeconds: number;
  sha256: string;
  generatedAt: string;
  status: 'complete';
}

export type ReferenceAudioMetadata = Omit<ReferenceAudioRecord, 'audio'>;

export interface ReferenceAudioIdentity {
  text: string;
  provider: ReferenceAudioProvider;
  voice: string;
  model: string;
}

export function referenceAudioSignature(identity: ReferenceAudioIdentity): string {
  return [
    normalizeSentenceText(identity.text),
    identity.provider,
    identity.voice.trim(),
    identity.model.trim(),
  ].join('\u0000');
}

export function referenceAudioKey(identity: ReferenceAudioIdentity): string {
  return stableHash(referenceAudioSignature(identity));
}

export function referenceAudioFileName(key: string): string {
  return `${REFERENCE_AUDIO_FOLDER}/${encodeURIComponent(key)}.mp3`;
}

export function isReferenceAudioProvider(value: unknown): value is ReferenceAudioProvider {
  return value === 'elevenlabs' || value === 'azure-speech';
}

export function isReferenceAudioMetadata(value: unknown): value is ReferenceAudioMetadata {
  if (!isRecord(value)) return false;
  if (value.version !== REFERENCE_AUDIO_VERSION) return false;
  if (!nonEmptyString(value.key) || !nonEmptyString(value.sentenceId) || !nonEmptyString(value.text)) return false;
  if (!isReferenceAudioProvider(value.provider)) return false;
  if (!nonEmptyString(value.voice) || !nonEmptyString(value.model) || !nonEmptyString(value.mimeType)) return false;
  if (typeof value.bytes !== 'number' || !Number.isFinite(value.bytes) || value.bytes <= 0) return false;
  if (typeof value.durationSeconds !== 'number' || !Number.isFinite(value.durationSeconds) || value.durationSeconds <= 0) return false;
  if (!nonEmptyString(value.sha256) || !nonEmptyString(value.generatedAt)) return false;
  return value.status === 'complete';
}

export function isReferenceAudioRecord(value: unknown): value is ReferenceAudioRecord {
  if (!isReferenceAudioMetadata(value) || !isRecord(value)) return false;
  const audio = (value as Record<string, unknown>).audio;
  return audio instanceof Blob && audio.size > 0;
}
