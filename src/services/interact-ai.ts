import type { AiSecrets, AiSettings } from '../domain/enrichment';
import { isRecord, nonEmptyString } from '../domain/guards';
import { parseInteractCorrection, parseInteractReply, type InteractCorrection, type InteractReply, type InteractReplyRole, type InteractSeverity } from '../domain/interact';
import { getTextModel } from '../domain/text-models';
import type { InteractUsage } from '../domain/interact';
import { sanitizeOpenRouterErrorDetail } from './openrouter';
import { nonReasoningCompletion } from './openrouter-request';
import { timedFetch } from './request-safety';

const API_BASE = 'https://openrouter.ai/api/v1';

const EDIT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    op: { type: 'string', enum: ['insert', 'delete', 'replace'] },
    original: { type: 'string', description: 'Fragmento literal del texto del estudiante. Vacío en insert.' },
    replacement: { type: 'string', description: 'Fragmento literal de la variante. Vacío en delete.' },
    kind: { type: 'string', enum: ['missing', 'wrong_word', 'word_order', 'structure', 'aspect', 'classifier', 'particle', 'collocation', 'register', 'redundant', 'other'] },
    class: { type: 'string', enum: ['fix', 'style'], description: 'fix si corrige un error; style si solo cambia registro, ritmo o formalidad.' },
    why: { type: 'string', description: 'Explicación en español, máximo 12 palabras.' },
  },
  required: ['op', 'original', 'replacement', 'kind', 'class', 'why'],
} as const;

const ISSUE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    kind: { type: 'string', enum: ['missing', 'wrong_word', 'word_order', 'structure', 'aspect', 'classifier', 'particle', 'collocation', 'register', 'redundant', 'other'] },
    fragment: { type: 'string', description: 'Fragmento literal del texto del estudiante que está mal. Vacío si el problema es una omisión.' },
    why: { type: 'string', description: 'Explicación en español, máximo 12 palabras.' },
    class: { type: 'string', enum: ['fix', 'style'], description: 'fix si es un error; style si solo es registro o naturalidad.' },
  },
  required: ['kind', 'fragment', 'why', 'class'],
} as const;

const CORRECTION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    intent: { type: 'string', enum: ['practice', 'question', 'instruction'], description: 'practice: oración para practicar; question: pregunta; instruction: pide explicar, definir o traducir.' },
    issues: { type: 'array', maxItems: 8, items: ISSUE_SCHEMA },
    variants: {
      type: 'array',
      minItems: 1,
      maxItems: 4,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          id: { type: 'string', enum: ['clear', 'formal', 'academic', 'spoken'] },
          label: { type: 'string', description: 'Etiqueta corta en chino, por ejemplo 简洁自然.' },
          text: { type: 'string', description: 'La variante completa en chino simplificado.' },
          pinyin: { type: 'string', description: 'Pinyin con tonos de la variante.' },
          edits: { type: 'array', maxItems: 14, items: EDIT_SCHEMA },
        },
        required: ['id', 'label', 'text', 'pinyin', 'edits'],
      },
    },
  },
  required: ['intent', 'issues', 'variants'],
} as const;

const REPLY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    zh: { type: 'string', description: 'Respuesta al mensaje en chino simplificado, respetando el límite del rol.' },
    es: { type: 'string', description: 'Traducción fiel de la respuesta al español, máximo 40 palabras.' },
  },
  required: ['zh', 'es'],
} as const;

const SEVERITY_RULES: Record<InteractSeverity, string> = {
  soft: 'Modo suave: corrige solo lo que impide entender o suena claramente mal. No propongas mejoras de estilo. En "edits", marca como fix solo lo imprescindible.',
  normal: 'Modo normal: corrige gramática, partículas y naturalidad básica. No reescribas la oración si se entiende. Distingue fix de style.',
  forensic: 'Modo forense: analiza gramática, orden, estructura, aspecto, clasificadores, registro y colocaciones. Señala también lo que suena artificial. No conserves una combinación solo porque es gramatical: si un nativo no la diría en ese registro, reformulala.',
};

const ROLE_RULES: Record<InteractReplyRole, string> = {
  chat: 'Rol Charla: respondé al último mensaje de forma natural y breve, máximo 55 caracteres. Si te pregunta algo, contestalo directamente. No respondas solo con otra pregunta.',
  teacher: 'Rol Profesor: respondé con precisión. Si preguntan por un carácter, una palabra o un uso, explicá el porqué y dá un ejemplo concreto. Máximo 110 caracteres. Si no estás seguro de un dato, especialmente una etimología, decilo con claridad; no inventes.',
  examiner: 'Rol Práctica: respondé primero al contenido del último mensaje, en una o dos frases claras, máximo 90 caracteres. No agregues consignas ni preguntas de práctica salvo que el estudiante las pida. Nunca respondas solo con una pregunta.',
};

function buildCorrectionPrompt(input: string, severity: InteractSeverity): string {
  return `Eres un corrector de chino simplificado para un estudiante hispanohablante de nivel intermedio. Recibes una sola oración o pregunta escrita por el estudiante.

Texto del estudiante:
"""
${input}
"""

${SEVERITY_RULES[severity]}

Paso 1. Diagnosticá los problemas reales en "issues":
- "fragment": fragmento literal del texto del estudiante que está mal. Vacío si el problema es una omisión.
- "kind": missing, wrong_word, word_order, structure, aspect, classifier, particle, collocation, register, redundant u other.
- "class": "fix" si es un error real; "style" si solo es registro o naturalidad.
- "why": explicación en español, máximo 12 palabras.
No inventes problemas: un fragmento de "issues" debe existir literalmente en el texto. Si la oración ya es correcta, "issues" debe ser [].

Paso 2. Escribí hasta 4 variantes de la MISMA idea. Todas deben ser correctas y completas: ninguna puede conservar un fragmento marcado con class "fix". Si una variante deja una construcción inválida, esa variante no sirve.
1. "clear" · 简洁自然: corrige todos los errores. Conserva el vocabulario y el orden cuando sea posible, pero nunca deja una construcción agramatical.
2. "formal" · 书面正式: registro escrito y cuidado, con conectores explícitos y sin marcas de oralidad.
3. "academic" · 学术严谨: preciso, nominal y técnico; adecuado para un texto académico.
4. "spoken" · 口语随意: como se diría hablando, con frases más cortas y partículas naturales.

Cada variante debe diferir en al menos una decisión estructural: orden, voz, nominalización, partículas o nivel de explicitud. Agregar 请 o cambiar 去 por 来 no alcanza para considerarla una variante distinta. No inventes contenido nuevo: todas expresan la misma idea.

Todas las variantes deben sonar como las escribiría un nativo del registro elegido. Si una combinación es comprensible pero rígida, inusual o parece un calco, reformulala aunque sea gramatical. Por ejemplo, 带有章法的逻辑思维 suena rígido; 有条理的逻辑思维 es más natural. Registrá esos casos como "style" en "issues".

Ejemplo de diferenciación (otra oración):
Texto: 我昨天去公园，天气很好，我们吃饭。
clear: 我昨天去了公园，天气很好，我们吃了饭。
formal: 昨天我去了公园，天气很好，随后我们用了餐。
academic: 昨日赴公园一行，天气晴好，之后我们用了餐。
spoken: 昨天我去公园了，天气特别好，然后我们吃了饭。

Cada variante debe incluir "edits", que describen qué cambió respecto del texto del estudiante:
- "op": insert (agregaste algo), delete (quitaste algo), replace (reemplazaste).
- "original": fragmento literal del texto del estudiante. Vacío en insert.
- "replacement": fragmento literal de la variante. Vacío en delete.
- "kind": el mismo vocabulario que en issues.
- "class": "fix" si corrige un error real; "style" si solo cambia registro, ritmo o formalidad.
- "why": explicación en español, máximo 12 palabras.
Si una variante es idéntica al texto del estudiante, "edits" debe ser [].

Preferí ediciones atómicas: un cambio por edición (insertar una partícula, reemplazar una palabra, reordenar un sintagma). No agrupes varias correcciones en un replace de toda la oración.

Clasificación de cambios:
- 请, 更加, 去→来, 推推看 y similares son "style", salvo que corrijan una agramaticalidad.
- Un sintagma que no existe (por ejemplo 喜欢书人), una partícula mal usada, un clasificador incorrecto o una palabra con significado equivocado son "fix".

Reglas estrictas:
- No inventes reglas gramaticales ni semánticas. Si no estás seguro de una restricción, no la afirmes.
- No expliques en chino: toda explicación va en español.
- No agregues información que el estudiante no haya dicho.
- Clasifica "intent": practice si es una oración para practicar; question si pregunta algo; instruction si pide explicar, definir o traducir, o si da una instrucción.

Antes de responder, compará cada variante con "issues": si alguna conserva un fragmento marcado como fix, corregila.

Responde solo con el JSON del schema.`;
}

function buildReplyPrompt(input: string, variant: string, history: readonly { input: string; reply: string }[], role: InteractReplyRole): string {
  const context = history.slice(-4).map((turn) => `Estudiante: ${turn.input}\nTú: ${turn.reply}`).join('\n');
  return `Eres un hablante nativo de chino que conversa con un estudiante hispanohablante de nivel intermedio.

${ROLE_RULES[role]}

${context ? `Contexto reciente:\n${context}\n` : ''}
El estudiante escribió: ${input}
La forma elegida de decirlo: ${variant}

Reglas:
- Respondé primero al contenido del último mensaje. Si es una pregunta o un pedido, contestalo directamente.
- No corrijas, no menciones errores y no des clases de gramática.
- No repitas tu mensaje anterior ni la oración del estudiante.
- No respondas solo con una pregunta.
- Si el estudiante pide explícitamente una respuesta o una explicación, dála aunque el rol sea Práctica.
- Respondé en chino simplificado natural.
- En "es" dá la traducción fiel al español.

Responde solo con el JSON del schema.`;
}

async function responseError(response: Response, action: string): Promise<Error> {
  let detail = '';
  try {
    const payload = await response.json() as unknown;
    if (isRecord(payload) && isRecord(payload.error)) detail = nonEmptyString(payload.error.message) ?? '';
  } catch { /* El estado HTTP sigue siendo útil. */ }
  const safeDetail = sanitizeOpenRouterErrorDetail(detail);
  return new Error(`OpenRouter rechazó ${action} (${response.status})${safeDetail ? `: ${safeDetail}` : ''}`);
}

interface CompletionRequest {
  model: string;
  apiKey: string;
  prompt: string;
  schemaName: string;
  schema: unknown;
  maxTokens: number;
  temperature: number;
  action: string;
}

interface CompletionResult {
  raw: unknown;
  usage?: InteractUsage;
}

function usageFrom(value: unknown, model: string): InteractUsage | undefined {
  if (!isRecord(value)) return undefined;
  const count = (input: unknown) => typeof input === 'number' && Number.isFinite(input) ? Math.max(0, Math.trunc(input)) : undefined;
  const promptTokens = count(value.prompt_tokens);
  const completionTokens = count(value.completion_tokens);
  const totalTokens = count(value.total_tokens) ?? (promptTokens !== undefined || completionTokens !== undefined ? (promptTokens ?? 0) + (completionTokens ?? 0) : undefined);
  let costUsd = typeof value.cost === 'number' && Number.isFinite(value.cost) ? Math.max(0, value.cost) : undefined;
  let estimated = false;
  if (costUsd === undefined) {
    const price = getTextModel(model);
    if (price) {
      costUsd = ((promptTokens ?? 0) / 1_000_000) * price.inputUsdPerMillion + ((completionTokens ?? 0) / 1_000_000) * price.outputUsdPerMillion;
      estimated = true;
    }
  }
  const usage: InteractUsage = {
    ...(promptTokens !== undefined ? { promptTokens } : {}),
    ...(completionTokens !== undefined ? { completionTokens } : {}),
    ...(totalTokens !== undefined ? { totalTokens } : {}),
    ...(costUsd !== undefined ? { costUsd } : {}),
    ...(estimated ? { estimated: true } : {}),
  };
  return Object.keys(usage).length ? usage : undefined;
}

async function requestJson(request: CompletionRequest): Promise<CompletionResult> {
  const response = await timedFetch(`${API_BASE}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${request.apiKey.trim()}`, 'Content-Type': 'application/json', 'X-Title': 'Mo Reader' },
    body: JSON.stringify({
      model: request.model,
      messages: [{ role: 'user', content: request.prompt }],
      temperature: request.temperature,
      ...nonReasoningCompletion(request.maxTokens),
      response_format: { type: 'json_schema', json_schema: { name: request.schemaName, strict: true, schema: request.schema } },
      provider: { require_parameters: true },
      usage: { include: true },
    }),
  }, { timeoutMs: 75_000, timeoutMessage: 'La IA tardó demasiado en responder. Intenta de nuevo.' });
  if (!response.ok) throw await responseError(response, request.action);
  const payload = await response.json() as unknown;
  if (!isRecord(payload) || !Array.isArray(payload.choices) || !isRecord(payload.choices[0]) || !isRecord(payload.choices[0].message)) {
    throw new Error('OpenRouter devolvió una respuesta incompleta.');
  }
  const content = nonEmptyString(payload.choices[0].message.content);
  if (!content) throw new Error('OpenRouter no devolvió contenido.');
  try {
    return { raw: JSON.parse(content) as unknown, usage: usageFrom(payload.usage, request.model) };
  } catch {
    throw new Error('OpenRouter devolvió JSON inválido.');
  }
}

function primaryModel(settings: AiSettings, kind: 'context' | 'word'): string {
  return kind === 'context'
    ? settings.openRouterContextModel || settings.openRouterWordModel
    : settings.openRouterWordModel || settings.openRouterContextModel;
}

function fallbackModel(settings: AiSettings, kind: 'context' | 'word'): string {
  return kind === 'context'
    ? settings.openRouterContextFallbackModel || settings.openRouterWordFallbackModel
    : settings.openRouterWordFallbackModel || settings.openRouterContextFallbackModel;
}

export interface InteractModelResult<T> {
  value: T;
  /** Modelo que efectivamente respondió (puede ser el de respaldo). */
  model: string;
  usage?: InteractUsage;
}

type ModelRun<T> = { value: T; usage?: InteractUsage };

async function withFallback<T>(settings: AiSettings, kind: 'context' | 'word', run: (model: string) => Promise<ModelRun<T>>): Promise<InteractModelResult<T>> {
  const primary = primaryModel(settings, kind);
  try {
    const result = await run(primary);
    return { value: result.value, model: primary, usage: result.usage };
  } catch (reason) {
    const fallback = fallbackModel(settings, kind);
    if (!fallback || fallback === primary) throw reason;
    const result = await run(fallback);
    return { value: result.value, model: fallback, usage: result.usage };
  }
}

async function runWithModel<T>(
  settings: AiSettings,
  kind: 'context' | 'word',
  options: { model?: string } | undefined,
  run: (model: string) => Promise<ModelRun<T>>,
): Promise<InteractModelResult<T>> {
  const explicit = options?.model?.trim();
  // Un modelo elegido a mano no cae en silencio a otro: si falla, el usuario
  // tiene que verlo y decidir.
  if (explicit) {
    const result = await run(explicit);
    return { value: result.value, model: explicit, usage: result.usage };
  }
  return withFallback(settings, kind, run);
}

export async function correctInteractSentence(input: string, severity: InteractSeverity, settings: AiSettings, secrets: AiSecrets, options?: { model?: string }): Promise<InteractModelResult<InteractCorrection>> {
  if (!secrets.openRouterApiKey.trim()) throw new Error('Configura la API key de OpenRouter en IA y voz.');
  return runWithModel(settings, 'context', options, async (model) => {
    const response = await requestJson({
      model,
      apiKey: secrets.openRouterApiKey,
      prompt: buildCorrectionPrompt(input, severity),
      schemaName: 'mo_reader_interact_correction',
      schema: CORRECTION_SCHEMA,
      maxTokens: 2200,
      temperature: 0.25,
      action: 'la corrección',
    });
    return { value: parseInteractCorrection(response.raw, input), usage: response.usage };
  });
}

export async function replyInteract(input: string, variant: string, history: readonly { input: string; reply: string }[], role: InteractReplyRole, settings: AiSettings, secrets: AiSecrets, options?: { model?: string }): Promise<InteractModelResult<InteractReply>> {
  if (!secrets.openRouterApiKey.trim()) throw new Error('Configura la API key de OpenRouter en IA y voz.');
  return runWithModel(settings, 'word', options, async (model) => {
    const response = await requestJson({
      model,
      apiKey: secrets.openRouterApiKey,
      prompt: buildReplyPrompt(input, variant, history, role),
      schemaName: 'mo_reader_interact_reply',
      schema: REPLY_SCHEMA,
      maxTokens: 650,
      temperature: role === 'examiner' ? 0.8 : 0.65,
      action: 'la respuesta',
    });
    return { value: parseInteractReply(response.raw), usage: response.usage };
  });
}
