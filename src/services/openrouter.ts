import { isCompactChineseParagraph, WORD_INSIGHT_VERSION, type AiSettings, type WordInsight, type WordLinguistics, type WordPartOfSpeech, type WordRelationType } from '../domain/enrichment';
import { COLLOCATION_CATEGORIES, COLLOCATION_MAX_COUNT, COLLOCATION_MIN_COUNT, COLLOCATION_TARGET_COUNT, MAX_COLLOCATION_CHARACTERS, parseCollocationSet, type CollocationSet } from '../domain/collocation';
import type { DictionaryEntry } from '../domain/models';
import { isRecord, nonEmptyString } from '../domain/guards';
import { timedFetch } from './request-safety';
import { LEXICON_SCHEMA_VERSION, normalizePinyinToneless, validateLexicalEntry, type LexicalEntryV1 } from '../domain/lexicon';
import { nonReasoningCompletion } from './openrouter-request';

const API_BASE = 'https://openrouter.ai/api/v1';
const FREQUENCIES = new Set(['cotidiana', 'frecuente', 'situacional', 'formal', 'literaria', 'rara']);
const PARTS_OF_SPEECH = ['noun', 'verb', 'adjective', 'adverb', 'pronoun', 'numeral', 'classifier', 'preposition', 'conjunction', 'particle', 'auxiliary', 'idiom', 'phrase', 'other'] as const;
const RELATION_TYPES = ['synonym', 'antonym', 'alternative', 'collocation'] as const;

const LEXICAL_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    hanzi: { type: 'string' },
    pinyin: { type: 'string', description: 'Pinyin con marcas de tono y espacios entre sílabas.' },
    meaningsEs: {
      type: 'array', minItems: 1, maxItems: 3,
      items: { type: 'string', description: 'Acepción breve y natural en español neutro.' },
    },
  },
  required: ['hanzi', 'pinyin', 'meaningsEs'],
} as const;

export const LINGUISTICS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    partOfSpeech: { type: 'array', minItems: 1, maxItems: 3, items: { type: 'string', enum: PARTS_OF_SPEECH } },
    semanticTags: { type: 'array', minItems: 1, maxItems: 3, items: { type: 'string', description: 'Tema semántico breve en español neutro.' } },
    relatedWords: {
      type: 'array', maxItems: 5,
      items: {
        type: 'object', additionalProperties: false,
        properties: { word: { type: 'string', description: 'Palabra relacionada en chino simplificado.' }, type: { type: 'string', enum: RELATION_TYPES } },
        required: ['word', 'type'],
      },
    },
  },
  required: ['partOfSpeech', 'semanticTags', 'relatedWords'],
} as const;

export function sanitizeOpenRouterErrorDetail(value: string): string {
  return value
    .replace(/Bearer\s+[^\s"']+/gi, 'Bearer [oculto]')
    .replace(/sk-[a-z0-9_-]{12,}/gi, '[clave oculta]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 260);
}

async function openRouterRequestError(response: Response, action: string): Promise<Error> {
  let detail = '';
  let code = '';
  try {
    const payload = await response.json() as unknown;
    if (isRecord(payload) && isRecord(payload.error)) {
      detail = nonEmptyString(payload.error.message) ?? '';
      code = String(payload.error.code ?? '');
    }
    if (!detail && isRecord(payload)) detail = nonEmptyString(payload.message) ?? '';
  } catch { /* El estado HTTP sigue siendo suficiente si el cuerpo no es JSON. */ }
  const safeDetail = sanitizeOpenRouterErrorDetail(detail);
  if (response.status === 429 || code === '429' || code === 'rate_limit_exceeded') return new Error(`${action}: el proveedor alcanzó un límite temporal. El texto y el audio no fueron generados; espera o utiliza el modelo de respaldo.${safeDetail ? ` Detalle: ${safeDetail}` : ''}`);
  if (response.status === 402) return new Error(`${action}: la cuenta o la clave no tienen saldo disponible.${safeDetail ? ` Detalle: ${safeDetail}` : ''}`);
  if (response.status === 401) return new Error(`${action}: la API key no fue aceptada.`);
  if (/moderation|safety|policy|content.?filter/i.test(`${code} ${safeDetail}`)) return new Error(`${action}: el proveedor rechazó el contenido por su política de moderación.${safeDetail ? ` Detalle: ${safeDetail}` : ''}`);
  return new Error(`${action} (${response.status})${safeDetail ? `: ${safeDetail}` : ''}`);
}

const RESPONSE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    explanationZh: { type: 'string', description: '一个自然、连贯、无标题的中文段落，说明词义、语域、常用程度、是否值得记忆以及更常用的替代说法。' },
    frequency: { type: 'string', enum: [...FREQUENCIES] },
    memorize: { type: 'boolean' },
    preferredAlternativeZh: { type: ['string', 'null'] },
    alternativesZh: {
      type: 'array', minItems: 0, maxItems: 3,
      items: { type: 'string', description: '真正可以替换目标词的现代汉语表达，简体中文，不带标点、拼音或上下文；不要包含目标词本身。没有自然替代时返回空数组。' },
    },
    examples: {
      type: 'array', minItems: 2, maxItems: 2,
      items: {
        type: 'object', additionalProperties: false,
        properties: { zh: { type: 'string' }, pinyin: { type: 'string' } },
        required: ['zh', 'pinyin'],
      },
    },
    linguistics: LINGUISTICS_SCHEMA,
  },
  required: ['explanationZh', 'frequency', 'memorize', 'preferredAlternativeZh', 'alternativesZh', 'examples', 'linguistics'],
} as const;

function buildPrompt(entry: DictionaryEntry, context: string): string {
  return `你是一位为成年学习者讲解现代汉语词汇的老师。请分析“${entry.hanzi}”（拼音：${entry.pinyin}；词典义：${entry.meaning}）。语境：${context || '无额外语境'}。\n\nexplanationZh 必须是一个自然、像真人老师口头讲解的中文段落，35到120个汉字，不要标题、列表、换行、西班牙语或拼音。段落中自然地说明核心含义、日常使用情况、语域、是否值得记忆；如果有更常用的近义表达，也自然地说明。不要编造词源或文化背景。\n\nalternativesZh 用简体中文列出 0 到 3 个真正可以替换该词的表达，不要包含目标词本身，不带标点、拼音或上下文；没有自然替代时返回空数组。\n\nexplanationZh 里请把 alternativesZh 中的表达，以及一到两个常见搭配，用「」括起来；括号内必须是完整的词或短语，不要把整句或上下文括进去。\n\nexamples 必须是两个简短、自然、日常的中文例句，每句不超过24个汉字，并提供准确拼音。linguistics.partOfSpeech 最多选择三个准确词类；semanticTags 用一到三个简短的西班牙语主题；relatedWords 最多给五个真正有助于学习的现代汉语词，并标明同义词、反义词、更常用替代词或常见搭配。不要把目标词本身列为相关词。只返回符合 schema 的 JSON。`;
}

export function parseLinguistics(raw: unknown, model: string, usage: unknown, targetWord = ''): WordLinguistics {
  if (!isRecord(raw)) throw new Error('Falta la clasificación lingüística.');
  const partOfSpeech = Array.isArray(raw.partOfSpeech) ? [...new Set(raw.partOfSpeech.filter((item): item is WordPartOfSpeech => typeof item === 'string' && PARTS_OF_SPEECH.includes(item as WordPartOfSpeech)))] : [];
  const semanticTags = Array.isArray(raw.semanticTags) ? [...new Set(raw.semanticTags.map(nonEmptyString).filter((item): item is string => Boolean(item)))].slice(0, 3) : [];
  const relatedWords = Array.isArray(raw.relatedWords) ? raw.relatedWords.flatMap((item) => {
    if (!isRecord(item)) return [];
    const word = nonEmptyString(item.word);
    const type = nonEmptyString(item.type);
    return word && word !== targetWord && type && RELATION_TYPES.includes(type as WordRelationType) ? [{ word, type: type as WordRelationType }] : [];
  }).filter((relation, index, items) => items.findIndex((candidate) => candidate.word === relation.word && candidate.type === relation.type) === index).slice(0, 5) : [];
  if (!partOfSpeech.length || !semanticTags.length) throw new Error('La clasificación lingüística está incompleta.');
  const usageRecord = isRecord(usage) ? usage : {};
  return {
    partOfSpeech, semanticTags, relatedWords,
    generation: {
      provider: 'openrouter', model, promptVersion: 1, generatedAt: new Date().toISOString(),
      inputTokens: typeof usageRecord.prompt_tokens === 'number' ? usageRecord.prompt_tokens : undefined,
      outputTokens: typeof usageRecord.completion_tokens === 'number' ? usageRecord.completion_tokens : undefined,
      costUsd: typeof usageRecord.cost === 'number' ? usageRecord.cost : undefined,
    },
  };
}

function parseInsight(raw: unknown, entry: DictionaryEntry, model: string, usage: unknown): WordInsight {
  if (!isRecord(raw)) throw new Error('El modelo no devolvió un objeto JSON.');
  const explanationZh = nonEmptyString(raw.explanationZh);
  const frequency = nonEmptyString(raw.frequency);
  const examples = Array.isArray(raw.examples) ? raw.examples : [];
  if (!explanationZh || !isCompactChineseParagraph(explanationZh)) throw new Error('La explicación china no cumple el formato compacto.');
  if (!frequency || !FREQUENCIES.has(frequency)) throw new Error('La frecuencia generada no es válida.');
  if (typeof raw.memorize !== 'boolean') throw new Error('Falta la recomendación de memorización.');
  if (examples.length !== 2) throw new Error('Deben existir exactamente dos ejemplos.');
  const parsedExamples = examples.map((example) => {
    if (!isRecord(example)) throw new Error('Un ejemplo no es válido.');
    const zh = nonEmptyString(example.zh);
    const pinyin = nonEmptyString(example.pinyin);
    if (!zh || !pinyin || zh.length > 30 || !/[\u3400-\u9fff]/.test(zh)) throw new Error('Un ejemplo no cumple el formato chino.');
    return { zh, pinyin };
  }) as [{ zh: string; pinyin: string }, { zh: string; pinyin: string }];
  const alternativesZh = Array.isArray(raw.alternativesZh)
    ? [...new Set(raw.alternativesZh
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim())
      .filter((item) => item && item !== entry.hanzi))].slice(0, 3)
    : [];
  const usageRecord = isRecord(usage) ? usage : {};
  return {
    version: WORD_INSIGHT_VERSION,
    word: entry.hanzi,
    pinyin: entry.pinyin,
    explanationZh,
    examples: parsedExamples,
    alternativesZh,
    usage: {
      frequency: frequency as WordInsight['usage']['frequency'],
      memorize: raw.memorize,
      preferredAlternativeZh: raw.preferredAlternativeZh === null ? null : nonEmptyString(raw.preferredAlternativeZh),
    },
    linguistics: parseLinguistics(raw.linguistics, model, usage, entry.hanzi),
    generation: {
      provider: 'openrouter', model, promptVersion: 4, generatedAt: new Date().toISOString(),
      inputTokens: typeof usageRecord.prompt_tokens === 'number' ? usageRecord.prompt_tokens : undefined,
      outputTokens: typeof usageRecord.completion_tokens === 'number' ? usageRecord.completion_tokens : undefined,
      costUsd: typeof usageRecord.cost === 'number' ? usageRecord.cost : undefined,
    },
  };
}

async function requestClassification(entry: DictionaryEntry, insight: WordInsight, model: string, apiKey: string): Promise<WordLinguistics> {
  const prompt = `请只为这个现代汉语词生成结构化语言分类：“${entry.hanzi}”（拼音：${entry.pinyin}；词典义：${entry.meaning}）。已有说明：${insight.explanationZh}。partOfSpeech 最多选择三个准确词类；semanticTags 用一到三个简短的西班牙语主题；relatedWords 最多给五个真正有助于学习的简体中文词，并标明同义词、反义词、更常用替代词或常见搭配。不要列出目标词本身，只返回符合 schema 的 JSON。`;
  const response = await timedFetch(`${API_BASE}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey.trim()}`, 'Content-Type': 'application/json', 'X-Title': 'Mo Reader' },
    body: JSON.stringify({ model, messages: [{ role: 'user', content: prompt }], temperature: 0.2, ...nonReasoningCompletion(350), response_format: { type: 'json_schema', json_schema: { name: 'mo_reader_word_classification', strict: true, schema: LINGUISTICS_SCHEMA } }, provider: { require_parameters: true } }),
  });
  if (!response.ok) throw await openRouterRequestError(response, 'OpenRouter rechazó la clasificación');
  const payload = await response.json() as unknown;
  if (!isRecord(payload) || !Array.isArray(payload.choices) || !isRecord(payload.choices[0]) || !isRecord(payload.choices[0].message)) throw new Error('OpenRouter devolvió una clasificación incompleta.');
  const content = nonEmptyString(payload.choices[0].message.content);
  if (!content) throw new Error('OpenRouter no devolvió la clasificación.');
  let raw: unknown;
  try { raw = JSON.parse(content) as unknown; } catch { throw new Error('OpenRouter devolvió JSON inválido al clasificar.'); }
  return parseLinguistics(raw, model, payload.usage, entry.hanzi);
}

async function requestInsight(entry: DictionaryEntry, context: string, model: string, apiKey: string): Promise<WordInsight> {
  const response = await timedFetch(`${API_BASE}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey.trim()}`, 'Content-Type': 'application/json', 'X-Title': 'Mo Reader' },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: buildPrompt(entry, context) }],
      temperature: 0.35,
      ...nonReasoningCompletion(700),
      response_format: { type: 'json_schema', json_schema: { name: 'mo_reader_word_insight', strict: true, schema: RESPONSE_SCHEMA } },
    }),
  });
  if (!response.ok) throw await openRouterRequestError(response, 'OpenRouter rechazó la solicitud');
  const payload = await response.json() as unknown;
  if (!isRecord(payload) || !Array.isArray(payload.choices) || !isRecord(payload.choices[0]) || !isRecord(payload.choices[0].message)) throw new Error('OpenRouter devolvió una respuesta incompleta.');
  const content = nonEmptyString(payload.choices[0].message.content);
  if (!content) throw new Error('OpenRouter no devolvió contenido.');
  let raw: unknown;
  try { raw = JSON.parse(content) as unknown; } catch { throw new Error('OpenRouter devolvió JSON inválido.'); }
  return parseInsight(raw, entry, model, payload.usage);
}

async function requestLexicalEntry(hanzi: string, context: string, model: string, apiKey: string): Promise<LexicalEntryV1> {
  const prompt = `Actúa como lexicógrafo experto en chino moderno y español. Crea una ficha para la palabra china simplificada “${hanzi}”. Contexto real de lectura: ${context || 'sin contexto adicional'}. Devuelve exactamente el hanzi consultado, pinyin estándar con marcas de tono y entre una y tres acepciones breves en español neutro, ordenadas de la más útil en este contexto a las alternativas relevantes. No escribas explicaciones, ejemplos, etiquetas ni texto fuera del JSON. No inventes una palabra si el fragmento no constituye una unidad léxica válida.`;
  const response = await timedFetch(`${API_BASE}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey.trim()}`, 'Content-Type': 'application/json', 'X-Title': 'Mo Reader' },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.1,
      ...nonReasoningCompletion(220),
      response_format: { type: 'json_schema', json_schema: { name: 'mo_reader_lexical_entry', strict: true, schema: LEXICAL_SCHEMA } },
      provider: { require_parameters: true },
    }),
  });
  if (!response.ok) throw await openRouterRequestError(response, 'OpenRouter rechazó la ficha léxica');
  const payload = await response.json() as unknown;
  if (!isRecord(payload) || !Array.isArray(payload.choices) || !isRecord(payload.choices[0]) || !isRecord(payload.choices[0].message)) throw new Error('OpenRouter devolvió una ficha léxica incompleta.');
  const content = nonEmptyString(payload.choices[0].message.content);
  if (!content) throw new Error('OpenRouter no devolvió la ficha léxica.');
  let raw: unknown;
  try { raw = JSON.parse(content) as unknown; } catch { throw new Error('OpenRouter devolvió JSON léxico inválido.'); }
  if (!isRecord(raw) || nonEmptyString(raw.hanzi) !== hanzi) throw new Error('La ficha generada no corresponde a la palabra solicitada.');
  const pinyin = nonEmptyString(raw.pinyin) ?? '';
  return validateLexicalEntry({
    ...raw,
    schemaVersion: LEXICON_SCHEMA_VERSION,
    pinyinToneless: normalizePinyinToneless(pinyin),
    status: 'provisional',
    source: { kind: 'llm', provider: 'openrouter', model },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
}

export interface OpenRouterKeyInfo {
  label: string | null;
  limit: number | null;
  limitRemaining: number | null;
  limitReset: string | null;
  usage: number;
  usageDaily: number;
  usageWeekly: number;
  usageMonthly: number;
  expiresAt: string | null;
}

export async function getOpenRouterKeyInfo(apiKey: string): Promise<OpenRouterKeyInfo> {
  if (!apiKey.trim()) throw new Error('Pega primero la API key de OpenRouter.');
  const response = await timedFetch(`${API_BASE}/key`, { headers: { Authorization: `Bearer ${apiKey.trim()}` } });
  if (!response.ok) throw await openRouterRequestError(response, 'La clave de OpenRouter no fue aceptada');
  const payload = await response.json() as unknown;
  if (!isRecord(payload) || !isRecord(payload.data)) throw new Error('OpenRouter devolvió información de cuenta inválida.');
  const data = payload.data;
  const value = (key: string) => typeof data[key] === 'number' ? data[key] as number : 0;
  return {
    label: nonEmptyString(data.label),
    limit: typeof data.limit === 'number' ? data.limit : null,
    limitRemaining: typeof data.limit_remaining === 'number' ? data.limit_remaining : null,
    limitReset: nonEmptyString(data.limit_reset),
    usage: value('usage'),
    usageDaily: value('usage_daily'),
    usageWeekly: value('usage_weekly'),
    usageMonthly: value('usage_monthly'),
    expiresAt: nonEmptyString(data.expires_at),
  };
}

export async function testOpenRouterKey(apiKey: string): Promise<string> {
  const info = await getOpenRouterKeyInfo(apiKey);
  return typeof info.limitRemaining === 'number' ? `OpenRouter conectado · saldo del límite: USD ${info.limitRemaining.toFixed(2)}` : 'OpenRouter conectado.';
}

export interface OpenRouterModelDiagnostic {
  scope: 'Palabras' | 'Contenido';
  model: string;
  ok: boolean;
  detail: string;
}

function reasoningTokens(payload: Record<string, unknown>): number {
  if (!isRecord(payload.usage) || !isRecord(payload.usage.completion_tokens_details)) return 0;
  const value = payload.usage.completion_tokens_details.reasoning_tokens;
  return typeof value === 'number' ? value : 0;
}

async function testOpenRouterModel(model: string, scope: OpenRouterModelDiagnostic['scope'], apiKey: string): Promise<OpenRouterModelDiagnostic> {
  const structured = scope === 'Palabras';
  const response = await timedFetch(`${API_BASE}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey.trim()}`, 'Content-Type': 'application/json', 'X-Title': 'Mo Reader' },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: structured ? '只返回 JSON，text 必须等于“正常”。' : '只回答：正常' }],
      temperature: 0,
      ...nonReasoningCompletion(48),
      ...(structured ? { response_format: { type: 'json_object' } } : {}),
      provider: { require_parameters: true },
    }),
  });
  if (!response.ok) throw await openRouterRequestError(response, `${scope}: ${model}`);
  const payload = await response.json() as unknown;
  if (!isRecord(payload) || !Array.isArray(payload.choices) || !isRecord(payload.choices[0]) || !isRecord(payload.choices[0].message)) throw new Error(`${scope}: ${model} devolvió una respuesta incompleta.`);
  const content = nonEmptyString(payload.choices[0].message.content);
  if (!content) throw new Error(`${scope}: ${model} no devolvió texto con el razonamiento desactivado.`);
  if (structured) {
    try {
      const parsed = JSON.parse(content) as unknown;
      if (!isRecord(parsed) || !nonEmptyString(parsed.text)) throw new Error();
    } catch { throw new Error(`${scope}: ${model} no respetó el JSON estructurado.`); }
  }
  const usedReasoning = reasoningTokens(payload);
  if (usedReasoning > 0) throw new Error(`${scope}: ${model} consumió ${usedReasoning} tokens de razonamiento aunque se solicitó desactivarlo.`);
  return { scope, model, ok: true, detail: 'respuesta válida sin razonamiento' };
}

export async function testConfiguredOpenRouterModels(settings: AiSettings, apiKey: string): Promise<OpenRouterModelDiagnostic[]> {
  if (!apiKey.trim()) throw new Error('Pega primero la API key de OpenRouter.');
  const checks: Array<[OpenRouterModelDiagnostic['scope'], string]> = [];
  for (const model of new Set([settings.openRouterWordModel, settings.openRouterWordFallbackModel].filter(Boolean))) checks.push(['Palabras', model]);
  for (const model of new Set([settings.openRouterContextModel, settings.openRouterContextFallbackModel].filter(Boolean))) checks.push(['Contenido', model]);
  const results: OpenRouterModelDiagnostic[] = [];
  for (const [scope, model] of checks) results.push(await testOpenRouterModel(model, scope, apiKey));
  return results;
}

export async function generateWordInsight(entry: DictionaryEntry, context: string, settings: AiSettings, apiKey: string): Promise<WordInsight> {
  if (!apiKey.trim()) throw new Error('Configura la API key de OpenRouter en IA y voz.');
  try {
    return await requestInsight(entry, context, settings.openRouterWordModel, apiKey);
  } catch (primaryReason) {
    if (!settings.openRouterWordFallbackModel || settings.openRouterWordFallbackModel === settings.openRouterWordModel) throw primaryReason;
    return requestInsight(entry, context, settings.openRouterWordFallbackModel, apiKey);
  }
}

export async function generateLexicalEntry(hanzi: string, context: string, settings: AiSettings, apiKey: string): Promise<LexicalEntryV1> {
  if (!apiKey.trim()) throw new Error('Configura la API key de OpenRouter en IA y voz.');
  try {
    return await requestLexicalEntry(hanzi, context, settings.openRouterWordModel, apiKey);
  } catch (primaryReason) {
    if (!settings.openRouterWordFallbackModel || settings.openRouterWordFallbackModel === settings.openRouterWordModel) throw primaryReason;
    return requestLexicalEntry(hanzi, context, settings.openRouterWordFallbackModel, apiKey);
  }
}

export async function classifyWordInsight(entry: DictionaryEntry, insight: WordInsight, settings: AiSettings, apiKey: string): Promise<WordInsight> {
  if (!apiKey.trim()) throw new Error('Configura la API key de OpenRouter en IA y voz.');
  try {
    return { ...insight, linguistics: await requestClassification(entry, insight, settings.openRouterWordModel, apiKey) };
  } catch (primaryReason) {
    if (!settings.openRouterWordFallbackModel || settings.openRouterWordFallbackModel === settings.openRouterWordModel) throw primaryReason;
    return { ...insight, linguistics: await requestClassification(entry, insight, settings.openRouterWordFallbackModel, apiKey) };
  }
}

// Esquema de las combinaciones léxicas (搭配). La generación usa el modelo de
// "Contenido" de OpenRouter, el mismo que las explicaciones contextuales.
export const COLLOCATION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    items: {
      type: 'array', minItems: COLLOCATION_MIN_COUNT, maxItems: COLLOCATION_MAX_COUNT,
      items: {
        type: 'object', additionalProperties: false,
        properties: {
          text: { type: 'string', description: `搭配 natural en chino simplificado, de 2 a ${MAX_COLLOCATION_CHARACTERS} caracteres, sin puntuación ni oración completa.` },
          pinyin: { type: 'string', description: 'Pinyin con marcas de tono y espacios entre sílabas.' },
          translation: { type: 'string', description: 'Traducción breve y natural en español neutro.' },
          category: { type: 'string', enum: [...COLLOCATION_CATEGORIES] },
        },
        required: ['text', 'pinyin', 'translation', 'category'],
      },
    },
  },
  required: ['items'],
} as const;

// Ejemplos few-shot para orientar el estilo. Se pueden refinar sin cambiar el
// resto del flujo.
const COLLOCATION_EXAMPLES = [
  '言辞犀利 → communication（言辞 incisivo）',
  '目光犀利 → perception（mirada penetrante）',
  '分析犀利 → work（análisis incisivo）',
];

function buildCollocationPrompt(entry: DictionaryEntry, context: string): string {
  return `你是一位为成年学习者讲解现代汉语搭配的老师。请为“${entry.hanzi}”（拼音：${entry.pinyin}；词典义：${entry.meaning}）生成 ${COLLOCATION_TARGET_COUNT} 个自然、简短、可复用的搭配。语境：${context || '无额外语境'}。

搭配不是完整的句子，而是 2 到 3 个词或短语单位的组合（可以包含必要的虚词或连接成分），必须自然、地道，并且包含目标词“${entry.hanzi}”。每个搭配最多 ${MAX_COLLOCATION_CHARACTERS} 个汉字，不加标点。

请尽量覆盖不同的使用领域，各取一个：
1. 语言与交流（说话、写作、表达、沟通）。
2. 情绪、感知或思维（感受、直觉、目光、判断、评价）。
3. 工作或日常活动（任务、分析、决定、谈判、技术）。

如果某个领域与目标词结合后并不自然，就改用一个真正常见、自然的搭配；宁可少给一个，也不要编造不自然的表达。

参考（仅示意格式，不要照抄）：${COLLOCATION_EXAMPLES.join('；')}。

每个搭配给出：简体中文 text、准确 pinyin、简短自然的西班牙语 translation，以及 category（communication / perception / work / other）。只返回符合 schema 的 JSON。`;
}

async function requestCollocations(entry: DictionaryEntry, context: string, model: string, apiKey: string): Promise<CollocationSet> {
  const response = await timedFetch(`${API_BASE}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey.trim()}`, 'Content-Type': 'application/json', 'X-Title': 'Mo Reader' },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: buildCollocationPrompt(entry, context) }],
      temperature: 0.3,
      ...nonReasoningCompletion(500),
      response_format: { type: 'json_schema', json_schema: { name: 'mo_reader_collocations', strict: true, schema: COLLOCATION_SCHEMA } },
      provider: { require_parameters: true },
    }),
  });
  if (!response.ok) throw await openRouterRequestError(response, 'OpenRouter rechazó las combinaciones');
  const payload = await response.json() as unknown;
  if (!isRecord(payload) || !Array.isArray(payload.choices) || !isRecord(payload.choices[0]) || !isRecord(payload.choices[0].message)) throw new Error('OpenRouter devolvió combinaciones incompletas.');
  const content = nonEmptyString(payload.choices[0].message.content);
  if (!content) throw new Error('OpenRouter no devolvió combinaciones.');
  let raw: unknown;
  try { raw = JSON.parse(content) as unknown; } catch { throw new Error('OpenRouter devolvió JSON inválido al generar combinaciones.'); }
  return parseCollocationSet(raw, { word: entry.hanzi, model, usage: payload.usage });
}

export async function generateWordCollocations(entry: DictionaryEntry, context: string, settings: AiSettings, apiKey: string): Promise<CollocationSet> {
  if (!apiKey.trim()) throw new Error('Configura la API key de OpenRouter en IA y voz.');
  const primaryModel = settings.openRouterContextModel || settings.openRouterWordModel;
  try {
    return await requestCollocations(entry, context, primaryModel, apiKey);
  } catch (primaryReason) {
    if (!settings.openRouterContextFallbackModel || settings.openRouterContextFallbackModel === primaryModel) throw primaryReason;
    return requestCollocations(entry, context, settings.openRouterContextFallbackModel, apiKey);
  }
}

function extractChineseSessionText(content: string): string {
  const clean = content.trim().replace(/^```(?:json|text)?\s*/i, '').replace(/\s*```$/i, '').trim();
  try {
    const parsed = JSON.parse(clean) as unknown;
    if (isRecord(parsed)) {
      const candidate = nonEmptyString(parsed.textZh) ?? nonEmptyString(parsed.scriptZh) ?? nonEmptyString(parsed.chineseText);
      if (candidate) return candidate.trim();
    }
  } catch { /* El modelo puede devolver texto plano pese a la instrucción JSON. */ }
  const marker = clean.match(/(?:正文|中文正文|TEXT_ZH)\s*[:：]\s*([\s\S]+)/i);
  return (marker?.[1] ?? clean).trim();
}

export async function generateReuseChineseText(prompt: string, settings: AiSettings, apiKey: string, onProgress?: (message: string) => void): Promise<{ text: string; model: string }> {
  if (!apiKey.trim()) throw new Error('Configura la API key de OpenRouter en IA y voz.');
  const primaryModel = settings.openRouterContextModel || settings.openRouterWordModel;
  const fallbackModel = settings.openRouterContextFallbackModel.trim();
  const models = [...new Set([primaryModel, fallbackModel].filter(Boolean))];
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 120_000);
  const routeDescription = models.length > 1 ? `${models[0]} · respaldo ${models[1]}` : models[0];
  console.info(`[Mo Reader] OpenRouter sesión: iniciando generación con ${routeDescription}.`);
  onProgress?.(`OpenRouter: modelo principal ${models[0]}${models[1] ? ` · respaldo ${models[1]}` : ' · sin respaldo'}.`);
  let response: Response;
  try {
    response = await timedFetch(`${API_BASE}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey.trim()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...(models.length > 1 ? { models } : { model: primaryModel }),
      messages: [
        { role: 'system', content: '你是中文内容编辑。只输出最终的简体中文正文，不要标题、提纲、表格、解释、翻译、拼音、Markdown 或 JSON。正文应适合自然朗读，长度约为八到十分钟。' },
        { role: 'user', content: `${prompt}\n\n最终输出要求：只保留完整的简体中文正文。删除所有提纲、审计、比较、翻译和词汇表。` },
      ],
      // Keep the provider's budget bounded as a first protection; the review
      // screen then lets the user decide if a longer result is acceptable.
      ...nonReasoningCompletion(3500),
    }),
    signal: controller.signal,
  });
  } catch (reason) {
    if (controller.signal.aborted) throw new Error('OpenRouter tardó más de 2 minutos. La generación fue cancelada; revisa el uso en OpenRouter antes de reintentar.');
    throw reason;
  } finally {
    clearTimeout(timeout);
  }
  if (!response.ok) throw await openRouterRequestError(response, 'OpenRouter rechazó la generación de la sesión');
  const payload = await response.json() as unknown;
  if (!isRecord(payload) || !Array.isArray(payload.choices) || !isRecord(payload.choices[0]) || !isRecord(payload.choices[0].message)) throw new Error('OpenRouter devolvió una sesión incompleta.');
  const content = nonEmptyString(payload.choices[0].message.content);
  const text = content ? extractChineseSessionText(content) : '';
  if (!text || !/[\u3400-\u9fff]/u.test(text)) throw new Error('OpenRouter no devolvió un texto chino utilizable.');
  const resolvedModel = nonEmptyString(payload.model) ?? primaryModel;
  console.info(`[Mo Reader] OpenRouter sesión: texto recibido (${text.length} caracteres, modelo ${resolvedModel}).`);
  onProgress?.(`Texto chino generado con ${resolvedModel}.`);
  return { text, model: resolvedModel };
}
