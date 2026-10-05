import { buildChineseTtsText, type AiSecrets, type AiSettings, type WordInsight } from '../domain/enrichment';
import { synthesizeChineseText as synthesizeAzureText } from './azure-speech';
import { synthesizeChineseText as synthesizeElevenLabsText } from './elevenlabs';

export type PreferredTtsProvider = 'elevenlabs' | 'azure-speech';
export type WordTtsPreference = 'auto' | 'azure-speech' | 'elevenlabs';

export interface PreferredTtsResult {
  audio: Blob;
  provider: PreferredTtsProvider;
  voice: string;
  model: string;
  characterCount: number;
  fallbackReason?: string;
}

function message(reason: unknown): string {
  return reason instanceof Error ? reason.message : 'Error desconocido.';
}

function aborted(reason: unknown): boolean {
  return reason instanceof DOMException && reason.name === 'AbortError';
}

function canUseElevenLabs(settings: AiSettings, secrets: AiSecrets): boolean {
  return Boolean(secrets.elevenLabsApiKey.trim() && settings.elevenLabsVoiceId.trim());
}

function canUseAzure(settings: AiSettings, secrets: AiSecrets): boolean {
  return Boolean(secrets.azureSpeechApiKey.trim() && settings.azureRegion.trim() && settings.azureVoice.trim());
}

export function canSynthesizeWithFallback(settings: AiSettings, secrets: AiSecrets): boolean {
  return canUseElevenLabs(settings, secrets) || canUseAzure(settings, secrets);
}

export async function synthesizePreferredChineseText(text: string, settings: AiSettings, secrets: AiSecrets, signal?: AbortSignal): Promise<PreferredTtsResult> {
  let elevenLabsFailure = 'ElevenLabs no está configurado.';
  if (canUseElevenLabs(settings, secrets)) {
    try {
      const audio = await synthesizeElevenLabsText(text, settings, secrets.elevenLabsApiKey, signal);
      return { audio, provider: 'elevenlabs', voice: settings.elevenLabsVoiceName || settings.elevenLabsVoiceId, model: settings.elevenLabsModel, characterCount: [...text].length };
    } catch (reason) {
      if (aborted(reason)) throw reason;
      elevenLabsFailure = message(reason);
      console.warn('[Mo Reader] ElevenLabs no pudo generar el audio; probando Azure.', reason);
    }
  }

  if (!canUseAzure(settings, secrets)) throw new Error(`${elevenLabsFailure} Azure tampoco está configurado como respaldo.`);
  try {
    const generated = await synthesizeAzureText(text, settings, secrets.azureSpeechApiKey, signal);
    return { ...generated, provider: 'azure-speech', voice: settings.azureVoice, model: 'azure-neural', fallbackReason: elevenLabsFailure };
  } catch (reason) {
    if (aborted(reason)) throw reason;
    throw new Error(`Fallaron ambos motores de voz. ElevenLabs: ${elevenLabsFailure} Azure: ${message(reason)}`);
  }
}

export function synthesizePreferredInsight(insight: WordInsight, settings: AiSettings, secrets: AiSecrets, signal?: AbortSignal): Promise<PreferredTtsResult> {
  return synthesizePreferredChineseText(buildChineseTtsText(insight), settings, secrets, signal);
}

export async function synthesizeWordInsight(insight: WordInsight, settings: AiSettings, secrets: AiSecrets, preference: WordTtsPreference, signal?: AbortSignal): Promise<PreferredTtsResult> {
  const text = buildChineseTtsText(insight);
  if (preference === 'auto') return synthesizePreferredChineseText(text, settings, secrets, signal);
  if (preference === 'azure-speech') {
    if (!canUseAzure(settings, secrets)) throw new Error('Azure Speech no está configurado para generar el audio de palabras.');
    const generated = await synthesizeAzureText(text, settings, secrets.azureSpeechApiKey, signal);
    return { ...generated, provider: 'azure-speech', voice: settings.azureVoice, model: 'azure-neural' };
  }
  if (!canUseElevenLabs(settings, secrets)) throw new Error('ElevenLabs no está configurado para generar el audio de palabras.');
  const audio = await synthesizeElevenLabsText(text, settings, secrets.elevenLabsApiKey, signal);
  return { audio, provider: 'elevenlabs', voice: settings.elevenLabsVoiceName || settings.elevenLabsVoiceId, model: settings.elevenLabsModel, characterCount: [...text].length };
}
