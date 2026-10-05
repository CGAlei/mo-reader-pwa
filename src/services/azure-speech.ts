import type { AiSettings, WordInsight } from '../domain/enrichment';
import { buildChineseTtsText } from '../domain/enrichment';
import { createTimedRequestSignal } from './request-safety';

export interface AzureVoice {
  shortName: string;
  displayName: string;
  gender: 'Male' | 'Female';
  styles: string[];
}

interface AzureVoicePayload {
  ShortName?: string;
  LocalName?: string;
  DisplayName?: string;
  Gender?: string;
  Locale?: string;
  VoiceType?: string;
  StyleList?: string[];
}

const EXCLUDED_CHILD_VOICES = new Set(['zh-CN-XiaoshuangNeural', 'zh-CN-XiaoyouNeural']);

function voiceDisplayName(voice: AzureVoicePayload): string {
  const baseName = voice.LocalName || voice.DisplayName || voice.ShortName!;
  return voice.ShortName?.includes(':DragonHDFlashLatestNeural')
    ? `${baseName} · Dragon HD Flash`
    : baseName;
}

function endpoint(region: string, path: string): string {
  const normalized = region.trim().toLowerCase();
  if (!/^[a-z0-9-]+$/.test(normalized)) throw new Error('Configura una región válida de Azure Speech.');
  return `https://${normalized}.tts.speech.microsoft.com/cognitiveservices/${path}`;
}

export async function listAdultMandarinVoices(region: string, apiKey: string, signal?: AbortSignal): Promise<AzureVoice[]> {
  if (!apiKey.trim()) throw new Error('Pega primero la API key de Azure Speech.');
  const request = createTimedRequestSignal(signal, 30_000);
  try {
    const response = await fetch(endpoint(region, 'voices/list'), { headers: { 'Ocp-Apim-Subscription-Key': apiKey.trim() }, signal: request.signal });
    if (!response.ok) throw new Error(`Azure Speech rechazó la conexión (${response.status}). Comprueba clave y región.`);
    const payload = await response.json() as AzureVoicePayload[];
    return payload
      .filter((voice) => voice.Locale === 'zh-CN' && voice.VoiceType === 'Neural' && (voice.Gender === 'Male' || voice.Gender === 'Female'))
      .filter((voice) => Boolean(voice.ShortName) && !EXCLUDED_CHILD_VOICES.has(voice.ShortName!))
      .map((voice) => ({ shortName: voice.ShortName!, displayName: voiceDisplayName(voice), gender: voice.Gender as AzureVoice['gender'], styles: Array.isArray(voice.StyleList) ? voice.StyleList : [] }))
      .sort((left, right) => left.gender.localeCompare(right.gender) || left.displayName.localeCompare(right.displayName));
  } catch (reason) {
    if (request.timedOut()) throw new Error('Azure tardó demasiado en comprobar las voces.');
    throw reason;
  } finally {
    request.cleanup();
  }
}

function escapeXml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;');
}

export async function synthesizeChineseText(text: string, settings: AiSettings, apiKey: string, signal?: AbortSignal): Promise<{ audio: Blob; characterCount: number }> {
  if (!apiKey.trim()) throw new Error('Configura la API key de Azure Speech en IA y voz.');
  if (!text.trim()) throw new Error('El texto chino está vacío.');
  const rate = `${Math.round((settings.azureSpeed - 1) * 100)}%`;
  const timedRequest = createTimedRequestSignal(signal, 120_000);
  const request = (style: string) => {
    const content = style
      ? `<mstts:express-as style="${escapeXml(style)}">${escapeXml(text)}</mstts:express-as>`
      : escapeXml(text);
    const ssml = `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xmlns:mstts="https://www.w3.org/2001/mstts" xml:lang="zh-CN"><voice name="${escapeXml(settings.azureVoice)}"><prosody rate="${rate}">${content}</prosody></voice></speak>`;
    return fetch(endpoint(settings.azureRegion, 'v1'), {
      method: 'POST',
      headers: { 'Ocp-Apim-Subscription-Key': apiKey.trim(), 'Content-Type': 'application/ssml+xml', 'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3' },
      body: ssml,
      signal: timedRequest.signal,
    });
  };
  try {
    let response = await request(settings.azureStyle);
    // A 400 with an expressive style normally means that the selected voice
    // does not support it. Other failures may already be billable or temporary,
    // so they must never trigger a second request automatically.
    if (response.status === 400 && settings.azureStyle) response = await request('');
    if (!response.ok) throw new Error(`Azure Speech no pudo generar el audio (${response.status}).`);
    const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? '';
    if (!contentType.startsWith('audio/')) throw new Error('Azure Speech respondió sin un archivo de audio válido.');
    const audio = await response.blob();
    if (audio.size < 256) throw new Error('Azure Speech devolvió un audio vacío o incompleto.');
    return { audio, characterCount: [...text].length };
  } catch (reason) {
    if (timedRequest.timedOut()) throw new Error('Azure Speech superó los 2 minutos y fue cancelado. Revisa el consumo antes de reintentar.');
    throw reason;
  } finally {
    timedRequest.cleanup();
  }
}

export async function synthesizeChineseInsight(insight: WordInsight, settings: AiSettings, apiKey: string, signal?: AbortSignal): Promise<{ audio: Blob; characterCount: number }> {
  return synthesizeChineseText(buildChineseTtsText(insight), settings, apiKey, signal);
}
