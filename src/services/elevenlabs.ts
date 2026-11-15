import type { AiSettings, ElevenLabsProfile } from '../domain/enrichment';
import { isRecord, nonEmptyString } from '../domain/guards';
import type { WordTiming } from '../domain/models';
import { createTimedRequestSignal } from './request-safety';

const API_BASE = 'https://api.elevenlabs.io/v1';
const VOICES_API = 'https://api.elevenlabs.io/v2/voices?page_size=100';
// 24 kHz / 48 kbps mono: el mismo formato que usa Azure Speech. Para voz es
// suficiente y ocupa 2.67× menos que el formato por defecto de ElevenLabs
// (mp3_44100_128).
const OUTPUT_FORMAT = 'mp3_24000_48';
const STANDARD_TIMEOUT_MS = 120_000;
const AUDIO_PROCESSING_TIMEOUT_MS = 300_000;

export interface ElevenLabsSubscription {
  tier: string;
  status: string;
  creditsUsed: number;
  creditsLimit: number;
  creditsRemaining: number;
  nextResetAt: string | null;
  overageAmount: string | null;
  currency: string | null;
}

export interface ElevenLabsVoice {
  voiceId: string;
  name: string;
  category: string;
  previewUrl: string | null;
}

export interface ElevenLabsCharacterTiming {
  text: string;
  start: number;
  end: number;
}

export interface ElevenLabsWordTiming extends ElevenLabsCharacterTiming {
  loss?: number;
}

export interface ElevenLabsAlignment {
  characters: ElevenLabsCharacterTiming[];
  words: ElevenLabsWordTiming[];
  loss: number | null;
}

export interface ElevenLabsTimedSpeech {
  audio: Blob;
  alignment: ElevenLabsAlignment | null;
}

export interface ElevenLabsTranscript {
  text: string;
  languageCode: string;
  languageProbability: number | null;
  words: WordTiming[];
}

function safeDetail(value: string, apiKey: string): string {
  const withoutKey = apiKey.trim() ? value.replaceAll(apiKey.trim(), '[oculto]') : value;
  return withoutKey.replace(/sk_[A-Za-z0-9_-]{12,}/g, '[oculto]').slice(0, 280);
}

async function elevenLabsError(response: Response, apiKey: string, operation: 'voices' | 'tts' | 'alignment' | 'transcription' = 'tts'): Promise<Error> {
  let detail = '';
  let code = '';
  try {
    const payload = await response.json() as unknown;
    if (isRecord(payload) && isRecord(payload.detail)) {
      detail = nonEmptyString(payload.detail.message) ?? '';
      code = nonEmptyString(payload.detail.status) ?? '';
    } else if (isRecord(payload)) detail = nonEmptyString(payload.detail) ?? nonEmptyString(payload.message) ?? '';
  } catch { /* El estado HTTP conserva el diagnóstico principal. */ }

  if (response.status === 401) {
    if (code === 'quota_exceeded') return new Error('ElevenLabs no tiene créditos suficientes.');
    if (code.includes('permission') || code.includes('authorization')) {
      if (operation === 'alignment') return new Error('La API key es válida, pero no tiene permiso para Forced Alignment. Habilita Forced Alignment o Speech to Text en las restricciones de la clave.');
      if (operation === 'transcription') return new Error('La API key es válida, pero no tiene permiso para Speech to Text. Habilita Speech to Text en las restricciones de la clave.');
      if (operation === 'voices') return new Error('La API key es válida, pero no tiene permiso para consultar las voces de ElevenLabs. Revisa las restricciones de la clave.');
      return new Error('La API key es válida, pero no tiene permiso para generar audio con ElevenLabs. Revisa las restricciones de Text to Speech.');
    }
    if (code === 'invalid_api_key') {
      return new Error('La API key de ElevenLabs es inválida, está incompleta o fue desactivada. Crea una clave nueva y pega el valor completo.');
    }
    return new Error(`ElevenLabs no aceptó la API key${code ? ` (${safeDetail(code, apiKey)})` : ''}.`);
  }
  if (response.status === 402 || code === 'quota_exceeded') return new Error('ElevenLabs no tiene créditos suficientes.');
  if (response.status === 403) return new Error('La API key de ElevenLabs no tiene permiso para esta operación o restringe esta IP. Revisa sus permisos y restricciones.');
  if (response.status === 404 || code === 'voice_not_found') return new Error('La voz elegida ya no está disponible en ElevenLabs.');
  if (response.status === 422) return new Error(`ElevenLabs rechazó la configuración de voz${detail ? `: ${safeDetail(detail, apiKey)}` : '.'}`);
  if (response.status === 429) return new Error('ElevenLabs alcanzó el límite temporal de solicitudes. Intenta más tarde.');
  if (response.status >= 500) return new Error('ElevenLabs está temporalmente indisponible. El audio anterior se conserva.');
  return new Error(`ElevenLabs rechazó la solicitud (${response.status})${detail ? `: ${safeDetail(detail, apiKey)}` : ''}`);
}

function parseTranscript(payload: unknown): ElevenLabsTranscript | null {
  if (!isRecord(payload)) return null;
  const text = nonEmptyString(payload.text);
  const languageCode = nonEmptyString(payload.language_code);
  if (!text || !languageCode || !Array.isArray(payload.words)) return null;
  const words = payload.words.flatMap((item) => {
    if (!isRecord(item) || item.type !== 'word') return [];
    const word = nonEmptyString(item.text);
    const start = typeof item.start === 'number' ? item.start : null;
    const end = typeof item.end === 'number' ? item.end : null;
    return word && start !== null && end !== null && end >= start ? [{ text: word, start, end }] : [];
  });
  return {
    text,
    languageCode,
    languageProbability: typeof payload.language_probability === 'number' ? payload.language_probability : null,
    words,
  };
}

function connectionError(reason: unknown): Error {
  if (reason instanceof DOMException && reason.name === 'AbortError') return new Error('La generación de voz fue cancelada.');
  if (reason instanceof Error && !(reason instanceof TypeError)) return reason;
  return new Error('No se pudo conectar con ElevenLabs. Comprueba la conexión e inténtalo de nuevo.');
}

function timeoutError(operation: string): Error {
  return new Error(`${operation} superó el tiempo de espera y fue cancelado. Revisa el consumo en ElevenLabs antes de reintentar.`);
}

export async function getElevenLabsSubscription(apiKey: string, signal?: AbortSignal): Promise<ElevenLabsSubscription> {
  if (!apiKey.trim()) throw new Error('Pega primero la API key de ElevenLabs.');
  const request = createTimedRequestSignal(signal, STANDARD_TIMEOUT_MS);
  try {
    const response = await fetch(`${API_BASE}/user/subscription`, { headers: { Accept: 'application/json', 'xi-api-key': apiKey.trim() }, signal: request.signal });
    if (!response.ok) throw await elevenLabsError(response, apiKey, 'voices');
    const payload = await response.json() as unknown;
    if (!isRecord(payload)) throw new Error('ElevenLabs devolvió información de cuenta inválida.');
    const used = typeof payload.character_count === 'number' ? payload.character_count : null;
    const limit = typeof payload.character_limit === 'number' ? payload.character_limit : null;
    if (used === null || limit === null) throw new Error('ElevenLabs no informó el consumo de la cuenta.');
    const overage = isRecord(payload.current_overage) ? nonEmptyString(payload.current_overage.amount) : null;
    const resetUnix = typeof payload.next_character_count_reset_unix === 'number' ? payload.next_character_count_reset_unix : null;
    return {
      tier: nonEmptyString(payload.tier) ?? 'desconocido',
      status: nonEmptyString(payload.status) ?? 'desconocido',
      creditsUsed: used,
      creditsLimit: limit,
      creditsRemaining: Math.max(0, limit - used),
      nextResetAt: resetUnix ? new Date(resetUnix * 1000).toISOString() : null,
      overageAmount: overage,
      currency: nonEmptyString(payload.currency),
    };
  } catch (reason) {
    if (request.timedOut()) throw timeoutError('La consulta de cuenta');
    throw connectionError(reason);
  } finally {
    request.cleanup();
  }
}

export function applyElevenLabsProfile(text: string, profile: ElevenLabsProfile): string {
  void profile;
  return text.trim();
}

export function buildElevenLabsSpeechBody(text: string, settings: AiSettings) {
  return {
    text: applyElevenLabsProfile(text, settings.elevenLabsProfile),
    model_id: settings.elevenLabsModel,
    voice_settings: {
      stability: settings.elevenLabsStability,
      similarity_boost: settings.elevenLabsSimilarity,
    },
  } as const;
}

function buildElevenLabsTimestampedSpeechBody(text: string, settings: AiSettings) {
  return {
    text: text.trim(),
    model_id: settings.elevenLabsModel,
    voice_settings: {
      stability: settings.elevenLabsStability,
      similarity_boost: settings.elevenLabsSimilarity,
    },
  } as const;
}

function parseAlignment(value: unknown): ElevenLabsAlignment | null {
  if (!isRecord(value)) return null;
  const parseItems = (candidate: unknown): ElevenLabsCharacterTiming[] => {
    if (!Array.isArray(candidate)) return [];
    return candidate.flatMap((item) => {
      if (!isRecord(item)) return [];
      const text = nonEmptyString(item.text);
      const start = typeof item.start === 'number' ? item.start : null;
      const end = typeof item.end === 'number' ? item.end : null;
      return text && start !== null && end !== null && end >= start ? [{ text, start, end }] : [];
    });
  };
  const characters = parseItems(value.characters);
  const words = parseItems(value.words).map((item, index) => {
    const source = Array.isArray(value.words) && isRecord(value.words[index]) ? value.words[index] : null;
    return { ...item, ...(source && typeof source.loss === 'number' ? { loss: source.loss } : {}) };
  });
  const loss = typeof value.loss === 'number' ? value.loss : null;
  return characters.length || words.length ? { characters, words, loss } : null;
}

export function buildSessionWordTimings(alignment: ElevenLabsAlignment): WordTiming[] {
  return (alignment.characters.length ? alignment.characters : alignment.words)
    .filter((item) => item.text.length > 0)
    .map(({ text, start, end }) => ({ text, start, end }));
}

export async function synthesizeSessionWithAlignment(text: string, settings: AiSettings, apiKey: string, signal?: AbortSignal, onProgress?: (message: string) => void): Promise<ElevenLabsTimedSpeech> {
  if (!apiKey.trim()) throw new Error('Configura la API key de ElevenLabs en IA y voz.');
  if (!settings.elevenLabsVoiceId.trim()) throw new Error('Elige primero una voz de ElevenLabs en IA y voz.');
  const clean = text.trim();
  if (!clean) throw new Error('El texto de la sesión está vacío.');
  const request = createTimedRequestSignal(signal, STANDARD_TIMEOUT_MS);
  const progressTimer = setInterval(() => onProgress?.('ElevenLabs sigue generando el audio; todavía no hay un porcentaje disponible…'), 15_000);
  console.info('[Mo Reader] ElevenLabs TTS: iniciando (' + clean.length + ' caracteres, voz ' + settings.elevenLabsVoiceId.trim() + ').');
  try {
    const response = await fetch(`${API_BASE}/text-to-speech/${encodeURIComponent(settings.elevenLabsVoiceId.trim())}/with-timestamps?output_format=${OUTPUT_FORMAT}`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'xi-api-key': apiKey.trim() },
      body: JSON.stringify(buildElevenLabsTimestampedSpeechBody(clean, settings)),
      signal: request.signal,
    });
    if (!response.ok) throw await elevenLabsError(response, apiKey, 'tts');
    const payload = await response.json() as unknown;
    if (!isRecord(payload) || typeof payload.audio_base64 !== 'string') throw new Error('ElevenLabs no devolvió el audio con timestamps esperado.');
    const binary = atob(payload.audio_base64);
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    if (bytes.length < 256) throw new Error('ElevenLabs devolvió un audio vacío o incompleto.');
    const audio = new Blob([bytes], { type: 'audio/mpeg' });
    console.info('[Mo Reader] ElevenLabs TTS: audio recibido (' + audio.size + ' bytes).');
    return { audio, alignment: parseAlignment(payload.alignment) };
  } catch (reason) {
    console.error('[Mo Reader] ElevenLabs TTS: error.', reason);
    if (request.timedOut()) throw timeoutError('La generación de audio');
    throw connectionError(reason);
  } finally {
    request.cleanup();
    clearInterval(progressTimer);
  }
}

export async function forcedAlignSessionAudio(audio: Blob, text: string, apiKey: string, signal?: AbortSignal): Promise<ElevenLabsAlignment> {
  if (!apiKey.trim()) throw new Error('Configura la API key de ElevenLabs en IA y voz.');
  if (audio.size < 256) throw new Error('El audio de la sesión está vacío o incompleto.');
  if (!text.trim()) throw new Error('El texto de la sesión está vacío.');
  const request = createTimedRequestSignal(signal, AUDIO_PROCESSING_TIMEOUT_MS);
  console.info('[Mo Reader] ElevenLabs Forced Alignment: iniciando (' + text.trim().length + ' caracteres, ' + audio.size + ' bytes).');
  try {
    const form = new FormData();
    form.append('file', audio, 'session.mp3');
    form.append('text', text.trim());
    const response = await fetch(`${API_BASE}/forced-alignment`, { method: 'POST', headers: { Accept: 'application/json', 'xi-api-key': apiKey.trim() }, body: form, signal: request.signal });
    if (!response.ok) throw await elevenLabsError(response, apiKey, 'alignment');
    const alignment = parseAlignment(await response.json() as unknown);
    if (!alignment || !alignment.words.length) throw new Error('ElevenLabs no devolvió palabras alineadas para la sesión.');
    console.info('[Mo Reader] ElevenLabs Forced Alignment: completado (' + alignment.words.length + ' palabras, pérdida ' + (alignment.loss ?? 'n/d') + ').');
    return alignment;
  } catch (reason) {
    console.error('[Mo Reader] ElevenLabs Forced Alignment: error.', reason);
    if (request.timedOut()) throw timeoutError('Forced Alignment');
    throw connectionError(reason);
  } finally {
    request.cleanup();
  }
}

export async function transcribeSessionAudio(audio: Blob, apiKey: string, signal?: AbortSignal): Promise<ElevenLabsTranscript> {
  if (!apiKey.trim()) throw new Error('Configura primero la API key de ElevenLabs en IA y voz.');
  if (audio.size < 256) throw new Error('El audio de la sesión está vacío o incompleto.');
  const request = createTimedRequestSignal(signal, AUDIO_PROCESSING_TIMEOUT_MS);
  console.info('[Mo Reader] ElevenLabs Speech to Text: iniciando (' + audio.size + ' bytes).');
  try {
    const form = new FormData();
    form.append('file', audio, 'session.mp3');
    form.append('model_id', 'scribe_v2');
    form.append('language_code', 'zho');
    form.append('timestamps_granularity', 'word');
    form.append('tag_audio_events', 'false');
    form.append('diarize', 'false');
    const response = await fetch(`${API_BASE}/speech-to-text`, { method: 'POST', headers: { Accept: 'application/json', 'xi-api-key': apiKey.trim() }, body: form, signal: request.signal });
    if (!response.ok) throw await elevenLabsError(response, apiKey, 'transcription');
    const transcript = parseTranscript(await response.json() as unknown);
    if (!transcript) throw new Error('ElevenLabs no devolvió una transcripción china utilizable.');
    console.info('[Mo Reader] ElevenLabs Speech to Text: completado (' + transcript.words.length + ' palabras, idioma ' + transcript.languageCode + ').');
    return transcript;
  } catch (reason) {
    console.error('[Mo Reader] ElevenLabs Speech to Text: error.', reason);
    if (request.timedOut()) throw timeoutError('La transcripción');
    throw connectionError(reason);
  } finally {
    request.cleanup();
  }
}

export async function listElevenLabsVoices(apiKey: string, signal?: AbortSignal): Promise<ElevenLabsVoice[]> {
  if (!apiKey.trim()) throw new Error('Pega primero la API key de ElevenLabs.');
  const request = createTimedRequestSignal(signal, 30_000);
  try {
    const response = await fetch(VOICES_API, { headers: { 'xi-api-key': apiKey.trim() }, signal: request.signal });
    if (!response.ok) throw await elevenLabsError(response, apiKey, 'voices');
    const payload = await response.json() as unknown;
    if (!isRecord(payload) || !Array.isArray(payload.voices)) throw new Error('ElevenLabs devolvió una lista de voces inválida.');
    return payload.voices.flatMap((item) => {
      if (!isRecord(item)) return [];
      const voiceId = nonEmptyString(item.voice_id);
      const name = nonEmptyString(item.name);
      if (!voiceId || !name) return [];
      return [{ voiceId, name, category: nonEmptyString(item.category) ?? 'voice', previewUrl: nonEmptyString(item.preview_url) ?? null }];
    });
  } catch (reason) {
    if (request.timedOut()) throw timeoutError('La consulta de voces');
    throw connectionError(reason);
  } finally {
    request.cleanup();
  }
}

export async function synthesizeChineseText(text: string, settings: AiSettings, apiKey: string, signal?: AbortSignal): Promise<Blob> {
  if (!apiKey.trim()) throw new Error('Configura la API key de ElevenLabs en IA y voz.');
  if (!settings.elevenLabsVoiceId.trim()) throw new Error('Elige primero una voz de ElevenLabs en IA y voz.');
  const clean = text.trim();
  if (!clean) throw new Error('La explicación china está vacía.');
  const request = createTimedRequestSignal(signal, STANDARD_TIMEOUT_MS);
  try {
    const response = await fetch(`${API_BASE}/text-to-speech/${encodeURIComponent(settings.elevenLabsVoiceId.trim())}?output_format=${OUTPUT_FORMAT}`, {
      method: 'POST',
      headers: { Accept: 'audio/mpeg', 'Content-Type': 'application/json', 'xi-api-key': apiKey.trim() },
      body: JSON.stringify(buildElevenLabsSpeechBody(clean, settings)),
      signal: request.signal,
    });
    if (!response.ok) throw await elevenLabsError(response, apiKey, 'tts');
    const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? '';
    if (!contentType.startsWith('audio/')) throw new Error('ElevenLabs respondió sin un archivo de audio válido.');
    const audio = await response.blob();
    if (audio.size < 256) throw new Error('ElevenLabs devolvió un audio vacío o incompleto.');
    return audio.type ? audio : new Blob([await audio.arrayBuffer()], { type: contentType || 'audio/mpeg' });
  } catch (reason) {
    if (request.timedOut()) throw timeoutError('La generación de audio');
    throw connectionError(reason);
  } finally {
    request.cleanup();
  }
}

export const synthesizeContextualExplanation = synthesizeChineseText;
