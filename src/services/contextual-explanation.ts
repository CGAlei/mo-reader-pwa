import { buildContextualExplanationPrompt, parseContextualExplanation, type ContextualExplanation } from '../domain/contextual-explanation';
import type { AiSettings } from '../domain/enrichment';
import { isRecord, nonEmptyString } from '../domain/guards';
import { timedFetch } from './request-safety';
import { sanitizeOpenRouterErrorDetail } from './openrouter';
import { nonReasoningCompletion } from './openrouter-request';

const API_BASE = 'https://openrouter.ai/api/v1';

const CONTEXTUAL_EXPLANATION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    naturalMeaningEs: { type: 'string' },
    explanationZh: { type: 'string' },
    stableVsContextEs: { type: 'string' },
    connections: {
      type: 'array', minItems: 1, maxItems: 4,
      items: { type: 'object', additionalProperties: false, properties: { expression: { type: 'string' }, explanationEs: { type: 'string' } }, required: ['expression', 'explanationEs'] },
    },
    contrasts: {
      type: 'array', minItems: 1, maxItems: 3,
      items: { type: 'object', additionalProperties: false, properties: { alternative: { type: 'string' }, differenceEs: { type: 'string' } }, required: ['alternative', 'differenceEs'] },
    },
    targetAnalysis: {
      anyOf: [
        { type: 'null' },
        { type: 'object', additionalProperties: false, properties: { word: { type: 'string' }, contextualMeaningEs: { type: 'string' }, roleEs: { type: 'string' }, contributionEs: { type: 'string' } }, required: ['word', 'contextualMeaningEs', 'roleEs', 'contributionEs'] },
      ],
    },
  },
  required: ['naturalMeaningEs', 'explanationZh', 'stableVsContextEs', 'connections', 'contrasts', 'targetAnalysis'],
} as const;

async function responseError(response: Response): Promise<Error> {
  let detail = '';
  try {
    const payload = await response.json() as unknown;
    if (isRecord(payload) && isRecord(payload.error)) detail = nonEmptyString(payload.error.message) ?? '';
  } catch { /* El estado HTTP sigue siendo útil. */ }
  const safeDetail = sanitizeOpenRouterErrorDetail(detail);
  return new Error(`OpenRouter rechazó la explicación (${response.status})${safeDetail ? `: ${safeDetail}` : ''}`);
}

async function requestContextualExplanation(fragment: string, targetWord: string | null, model: string, apiKey: string): Promise<ContextualExplanation> {
  const response = await timedFetch(`${API_BASE}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey.trim()}`, 'Content-Type': 'application/json', 'X-Title': 'Mo Reader' },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: buildContextualExplanationPrompt(fragment, targetWord) }],
      temperature: 0.3,
      ...nonReasoningCompletion(1500),
      response_format: { type: 'json_schema', json_schema: { name: 'mo_reader_contextual_explanation', strict: true, schema: CONTEXTUAL_EXPLANATION_SCHEMA } },
      provider: { require_parameters: true },
    }),
  });
  if (!response.ok) throw await responseError(response);
  const payload = await response.json() as unknown;
  if (!isRecord(payload) || !Array.isArray(payload.choices) || !isRecord(payload.choices[0]) || !isRecord(payload.choices[0].message)) throw new Error('OpenRouter devolvió una explicación incompleta.');
  const content = nonEmptyString(payload.choices[0].message.content);
  if (!content) throw new Error('OpenRouter no devolvió contenido para el fragmento.');
  let raw: unknown;
  try { raw = JSON.parse(content) as unknown; } catch { throw new Error('OpenRouter devolvió una explicación con formato inválido.'); }
  return parseContextualExplanation(raw, { fragment, targetWord, model, usage: payload.usage });
}

export async function generateContextualExplanation(fragment: string, targetWord: string | null, settings: AiSettings, apiKey: string): Promise<ContextualExplanation> {
  if (!apiKey.trim()) throw new Error('Configura la API key de OpenRouter en IA y voz.');
  try {
    return await requestContextualExplanation(fragment, targetWord, settings.openRouterContextModel, apiKey);
  } catch (primaryReason) {
    if (!settings.openRouterContextFallbackModel || settings.openRouterContextFallbackModel === settings.openRouterContextModel) throw primaryReason;
    return requestContextualExplanation(fragment, targetWord, settings.openRouterContextFallbackModel, apiKey);
  }
}
