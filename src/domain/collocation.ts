import type { AiSettings } from './enrichment';
import { isRecord, nonEmptyString } from './guards';

export const COLLOCATION_VERSION = 1;
export const COLLOCATION_PROMPT_VERSION = 1;
export const COLLOCATION_TARGET_COUNT = 3;
export const COLLOCATION_MIN_COUNT = 2;
export const COLLOCATION_MAX_COUNT = 3;
// Un 搭配 natural ronda las 2-4 unidades. El límite de caracteres evita que el
// modelo devuelva una oración completa por error.
export const MAX_COLLOCATION_CHARACTERS = 12;

export const COLLOCATION_CATEGORIES = ['communication', 'perception', 'work', 'other'] as const;
export type CollocationCategory = typeof COLLOCATION_CATEGORIES[number];

export const COLLOCATION_CATEGORY_LABELS: Record<CollocationCategory, string> = {
  communication: 'Lenguaje',
  perception: 'Percepción',
  work: 'Trabajo',
  other: 'General',
};

export interface CollocationItem {
  id: string;
  text: string;
  pinyin: string;
  translation: string;
  category: CollocationCategory;
}

export interface CollocationSet {
  version: 1;
  word: string;
  items: CollocationItem[];
  generatedAt: string;
  generation: {
    provider: 'openrouter';
    model: string;
    promptVersion: number;
    generatedAt: string;
    inputTokens?: number;
    outputTokens?: number;
    costUsd?: number;
  };
}

export interface CollocationAudioRecord {
  version: 1;
  key: string;
  word: string;
  text: string;
  audio: Blob;
  signature: string;
  generation: {
    provider: 'azure-speech';
    model: 'azure-neural';
    voice: string;
    generatedAt: string;
    mimeType: string;
    characterCount: number;
  };
}

export interface CollocationActivity {
  version: 1;
  key: string;
  playCount: number;
  lastPlayedAt: string | null;
}

export function collocationSetKey(word: string): string {
  return word.trim();
}

export function collocationKey(word: string, text: string): string {
  return `${word.trim()}\u0000${text.trim()}`;
}

export function collocationAudioSignature(item: Pick<CollocationItem, 'text'>, settings: AiSettings): string {
  return JSON.stringify({
    text: item.text.trim(),
    azureRegion: settings.azureRegion.trim(),
    azureVoice: settings.azureVoice,
    azureStyle: settings.azureStyle,
    azureSpeed: settings.azureSpeed,
  });
}

export function emptyCollocationActivity(key: string): CollocationActivity {
  return { version: 1, key, playCount: 0, lastPlayedAt: null };
}

export function normalizeCollocationActivity(input: Partial<CollocationActivity> | null | undefined, key: string): CollocationActivity {
  return {
    version: 1,
    key,
    playCount: Math.max(0, Math.floor(Number(input?.playCount) || 0)),
    lastPlayedAt: typeof input?.lastPlayedAt === 'string' && input.lastPlayedAt ? input.lastPlayedAt : null,
  };
}

function parseCategory(value: unknown): CollocationCategory {
  const category = nonEmptyString(value);
  return category && (COLLOCATION_CATEGORIES as readonly string[]).includes(category) ? category as CollocationCategory : 'other';
}

// Valida la salida del modelo: combinaciones breves que contienen la palabra
// objetivo. Si una no cumple, se descarta; el conjunto necesita al menos dos.
export function parseCollocationSet(raw: unknown, input: { word: string; model: string; usage?: unknown; generatedAt?: string }): CollocationSet {
  if (!isRecord(raw) || !Array.isArray(raw.items)) throw new Error('El modelo no devolvió combinaciones estructuradas.');
  const word = input.word.trim();
  const seen = new Set<string>();
  const items: CollocationItem[] = [];
  for (const candidate of raw.items) {
    if (!isRecord(candidate)) continue;
    const text = nonEmptyString(candidate.text);
    const pinyin = nonEmptyString(candidate.pinyin);
    const translation = nonEmptyString(candidate.translation);
    if (!text || !pinyin || !translation) continue;
    const length = [...text].length;
    if (length < 2 || length > MAX_COLLOCATION_CHARACTERS) continue;
    if (!/[\u3400-\u9fff]/.test(text) || !text.includes(word)) continue;
    if (seen.has(text)) continue;
    seen.add(text);
    items.push({ id: collocationKey(word, text), text, pinyin, translation, category: parseCategory(candidate.category) });
    if (items.length >= COLLOCATION_MAX_COUNT) break;
  }
  if (items.length < COLLOCATION_MIN_COUNT) throw new Error('Las combinaciones generadas no son suficientes o no incluyen la palabra.');
  const usage = isRecord(input.usage) ? input.usage : {};
  return {
    version: COLLOCATION_VERSION,
    word,
    items,
    generatedAt: input.generatedAt ?? new Date().toISOString(),
    generation: {
      provider: 'openrouter', model: input.model, promptVersion: COLLOCATION_PROMPT_VERSION,
      generatedAt: input.generatedAt ?? new Date().toISOString(),
      inputTokens: typeof usage.prompt_tokens === 'number' ? usage.prompt_tokens : undefined,
      outputTokens: typeof usage.completion_tokens === 'number' ? usage.completion_tokens : undefined,
      costUsd: typeof usage.cost === 'number' ? usage.cost : undefined,
    },
  };
}

// Devuelve una permutación aleatoria de las claves evitando repetir la última
// reproducida al inicio del ciclo nuevo, para que no haya repeticiones
// inmediatas entre ciclos.
export function buildCollocationCycle(keys: readonly string[], previousLastKey: string | null = null, random: () => number = Math.random): string[] {
  const cycle = [...keys];
  for (let index = cycle.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    [cycle[index], cycle[swap]] = [cycle[swap], cycle[index]];
  }
  if (cycle.length > 1 && previousLastKey !== null && cycle[0] === previousLastKey) {
    [cycle[0], cycle[1]] = [cycle[1], cycle[0]];
  }
  return cycle;
}