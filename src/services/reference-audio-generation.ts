import type { AiSecrets, AiSettings } from '../domain/enrichment';
import { referenceAudioKey, type ReferenceAudioRecord } from '../domain/reference-audio';
import type { SentenceReference } from '../domain/word-references';
import { saveReferenceAudio } from './reference-audio-storage';
import { synthesizePreferredChineseText, type PreferredTtsResult } from './tts-fallback';
import { updateReferenceAudio } from './word-references-storage';

export interface GenerateReferenceAudioOptions {
  reference: SentenceReference;
  settings: AiSettings;
  secrets: AiSecrets;
  signal?: AbortSignal;
}

const inFlight = new Map<string, Promise<SentenceReference>>();

function requestKey(reference: SentenceReference, settings: AiSettings): string {
  return [
    reference.id,
    settings.elevenLabsVoiceId,
    settings.elevenLabsModel,
    settings.azureVoice,
  ].join('\u0000');
}

export function buildReferenceAudioRecord(input: {
  reference: SentenceReference;
  generated: PreferredTtsResult;
  durationSeconds: number;
  sha256: string;
  now?: string;
}): ReferenceAudioRecord {
  const { reference, generated } = input;
  const key = referenceAudioKey({
    text: reference.text,
    provider: generated.provider,
    voice: generated.voice,
    model: generated.model,
  });
  return {
    version: 1,
    key,
    sentenceId: reference.id,
    text: reference.text,
    audio: generated.audio,
    provider: generated.provider,
    voice: generated.voice,
    model: generated.model,
    mimeType: generated.audio.type || 'audio/mpeg',
    bytes: generated.audio.size,
    durationSeconds: input.durationSeconds,
    sha256: input.sha256,
    generatedAt: input.now ?? new Date().toISOString(),
    status: 'complete',
  };
}

export async function audioDurationSeconds(blob: Blob): Promise<number> {
  if (typeof AudioContext === 'undefined') throw new Error('El navegador no puede validar la duración del audio.');
  const context = new AudioContext();
  try {
    const buffer = await context.decodeAudioData(await blob.arrayBuffer());
    return buffer.duration;
  } finally {
    await context.close().catch(() => undefined);
  }
}

export async function sha256Hex(blob: Blob): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error('El navegador no puede verificar la integridad del audio. Abre Mo Reader en localhost o HTTPS.');
  const digest = await globalThis.crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function generateInternal(options: GenerateReferenceAudioOptions): Promise<SentenceReference> {
  const reference = options.reference;
  if (!reference.text.trim()) throw new Error('La oración está vacía.');

  const generated = await synthesizePreferredChineseText(reference.text, options.settings, options.secrets, options.signal);
  if (generated.audio.size <= 0) throw new Error('El proveedor devolvió un audio vacío.');
  if (generated.audio.type && !generated.audio.type.startsWith('audio/')) {
    throw new Error('El proveedor devolvió un archivo que no es de audio.');
  }

  const durationSeconds = await audioDurationSeconds(generated.audio);
  if (!Number.isFinite(durationSeconds) || durationSeconds < 0.2 || durationSeconds > 120) {
    throw new Error('El audio TTS tiene una duración inválida.');
  }

  const sha256 = await sha256Hex(generated.audio);
  const record = buildReferenceAudioRecord({ reference, generated, durationSeconds, sha256 });
  await saveReferenceAudio(record);

  const updated = await updateReferenceAudio(reference.id, {
    kind: 'tts',
    key: record.key,
    provider: record.provider,
    voice: record.voice,
    model: record.model,
    mimeType: record.mimeType,
    bytes: record.bytes,
    durationSeconds: record.durationSeconds,
    sha256: record.sha256,
    generatedAt: record.generatedAt,
  });
  if (!updated) throw new Error('La oración ya no existe en el banco.');
  return updated;
}

export function generateReferenceAudio(options: GenerateReferenceAudioOptions): Promise<SentenceReference> {
  const key = requestKey(options.reference, options.settings);
  const existing = inFlight.get(key);
  if (existing) return existing;
  const promise = generateInternal(options).finally(() => inFlight.delete(key));
  inFlight.set(key, promise);
  return promise;
}
