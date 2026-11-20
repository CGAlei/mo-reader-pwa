import { isRecord, nonEmptyString } from './guards';

export const TUTOR_VERSION = 1;
export const TUTOR_PROMPT_VERSION = 2;
export const MAX_TUTOR_EXPLANATION_CHARACTERS = 1600;
export const MIN_TUTOR_EXPLANATION_CHARACTERS = 50;

export interface TutorExplanationRecord {
  version: 1;
  id: string;
  targetWord: string;
  targetPinyin: string;
  comparisonWords: string[];
  userQuery?: string;
  explanationZh: string;
  huamianZh: string;
  distinctionsEs?: string;
  generatedAt: string;
  hasAudio: boolean;
  audioKey?: string;
  favorite?: boolean;
  generation?: {
    provider: 'openrouter';
    model: string;
    generatedAt: string;
    inputTokens?: number;
    outputTokens?: number;
    costUsd?: number;
  };
}

export interface TutorAudioRecord {
  version: 1;
  key: string;
  audio: Blob;
  mimeType: string;
  durationSeconds: number;
  source: 'elevenlabs' | 'azure-speech' | 'external';
  voice?: string;
  signature?: string;
  generatedAt: string;
}

export type TutorListeningOrder = 'random' | 'recent' | 'favorites';

export interface TutorListeningSettings {
  order: TutorListeningOrder;
  timerMinutes: 0 | 10 | 20 | 30 | 45;
  sessionSize: 0 | 5 | 10 | 20;
}

export interface TutorListeningSession {
  keys: string[];
  currentIndex: number;
  currentTime: number;
  startedAt: string;
  updatedAt: string;
  timerEndsAt: string | null;
  settings: TutorListeningSettings;
  playedKeys: string[];
  status: 'active' | 'paused' | 'completed' | 'stopped' | 'timer';
}

export function cleanComparisonWords(words: readonly string[], targetWord = ''): string[] {
  const normalizedTarget = targetWord.trim();
  const seen = new Set<string>();
  const output: string[] = [];
  for (const raw of words) {
    const item = raw.trim();
    if (!item || item === normalizedTarget || seen.has(item)) continue;
    seen.add(item);
    output.push(item);
  }
  return output.sort((a, b) => a.localeCompare(b));
}

export function tutorExplanationKey(targetWord: string, comparisonWords: readonly string[] = [], userQuery?: string): string {
  const cleanTarget = targetWord.trim();
  const cleanComps = cleanComparisonWords(comparisonWords, cleanTarget);
  const query = userQuery?.trim().replace(/\s+/g, ' ') ?? '';
  // La pregunta forma parte de la identidad: regenerar con otra duda no debe
  // sobrescribir la explicación anterior (IndexedDB usa el id como clave).
  return `${cleanTarget}\u0000${cleanComps.join(',')}${query ? `\u0001${query}` : ''}`;
}

export function buildTutorCycle(keys: readonly string[], previousLastKey: string | null = null, random: () => number = Math.random): string[] {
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

export function validateTutorExplanation(input: unknown): input is TutorExplanationRecord {
  if (!isRecord(input) || input.version !== 1) return false;
  if (!nonEmptyString(input.id) || !nonEmptyString(input.targetWord)) return false;
  if (!nonEmptyString(input.explanationZh) || !nonEmptyString(input.huamianZh)) return false;
  return Array.isArray(input.comparisonWords);
}

export function parseTutorExplanation(raw: unknown, input: { targetWord: string; targetPinyin?: string; comparisonWords?: string[]; userQuery?: string; model: string; usage?: unknown; generatedAt?: string }): TutorExplanationRecord {
  if (!isRecord(raw)) throw new Error('El tutor no devolvió una respuesta estructurada.');
  const explanationZh = nonEmptyString(raw.explanationZh);
  const huamianZh = nonEmptyString(raw.huamianZh);
  if (!explanationZh || !huamianZh) throw new Error('La respuesta del tutor está incompleta (falta explicación o imagen mental).');
  const length = [...explanationZh].length;
  if (length < MIN_TUTOR_EXPLANATION_CHARACTERS) throw new Error('La explicación del tutor es demasiado breve.');
  if (length > MAX_TUTOR_EXPLANATION_CHARACTERS) {
    console.warn(`[Mo Reader Tutor] Explicación de ${length} caracteres (supera el óptimo de ${MAX_TUTOR_EXPLANATION_CHARACTERS}).`);
  }
  const distinctionsEs = nonEmptyString(raw.distinctionsEs) ?? undefined;
  const targetWord = input.targetWord.trim();
  const comparisonWords = cleanComparisonWords(input.comparisonWords ?? [], targetWord);
  const id = tutorExplanationKey(targetWord, comparisonWords, input.userQuery);
  const usage = isRecord(input.usage) ? input.usage : {};
  const generatedAt = input.generatedAt ?? new Date().toISOString();

  return {
    version: 1,
    id,
    targetWord,
    targetPinyin: input.targetPinyin?.trim() || '',
    comparisonWords,
    userQuery: input.userQuery?.trim() || undefined,
    explanationZh,
    huamianZh,
    distinctionsEs,
    generatedAt,
    hasAudio: false,
    generation: {
      provider: 'openrouter',
      model: input.model,
      generatedAt,
      inputTokens: typeof usage.prompt_tokens === 'number' ? usage.prompt_tokens : undefined,
      outputTokens: typeof usage.completion_tokens === 'number' ? usage.completion_tokens : undefined,
      costUsd: typeof usage.cost === 'number' ? usage.cost : undefined,
    },
  };
}
