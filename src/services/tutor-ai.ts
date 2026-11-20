import { parseTutorExplanation, type TutorExplanationRecord } from '../domain/tutor';
import type { AiSecrets, AiSettings } from '../domain/enrichment';
import { isRecord, nonEmptyString } from '../domain/guards';
import { timedFetch } from './request-safety';
import { sanitizeOpenRouterErrorDetail } from './openrouter';
import { nonReasoningCompletion } from './openrouter-request';
import { synthesizePreferredChineseText } from './tts-fallback';

const API_BASE = 'https://openrouter.ai/api/v1';

const TUTOR_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    explanationZh: { type: 'string', description: '一段连续、口语化、适合朗读的简体中文讲解：先给画面，再讲核心、日常口语用法与例子、什么时候别用，然后逐一对比每个词，最后给判断标准和一句安全说法。不要标题、编号或换行。' },
    huamianZh: { type: 'string', description: '用一句20到30个汉字的简体中文概括目标词在脑海中呈现的画面。' },
    distinctionsEs: { type: 'string', description: '用2到4句自然、中性的西班牙语总结目标词与对比词最关键的语用差异。' },
  },
  required: ['explanationZh', 'huamianZh', 'distinctionsEs'],
} as const;

export function buildTutorPrompt(targetWord: string, targetPinyin: string, comparisonWords: readonly string[], userQuery?: string): string {
  const comparisons = comparisonWords.map((word) => word.trim()).filter(Boolean);
  const comparisonCount = comparisons.length;
  const comparisonList = comparisons.join('、');
  const query = userQuery?.trim();
  const lengthHint = comparisonCount
    ? `整体长度大约在 ${180 + comparisonCount * 130} 到 ${280 + comparisonCount * 200} 个汉字之间；对比词越多，讲解要越充分，但不要重复啰嗦。`
    : '整体长度大约在 200 到 340 个汉字之间。';
  return `你是一位博学、温和、善于用“画面”讲课的现代汉语老师，正和一位已经达到中高级水平的学生面对面交谈。学生想真正“会用”一个词，而不是只记住词典义。

目标词：“${targetWord}”（拼音：${targetPinyin || '未提供'}）。
${comparisonCount ? `需要重点对比的词：${comparisonList}。` : '本次没有指定对比词，请围绕目标词本身展开。'}
${query ? `学生的问题或想放进句子的场景：${query}` : ''}

请用第一人称、对着学生说话的口吻，写一段可以自然朗读的简体中文讲解（字段 explanationZh），并尽量按下面的顺序组织；不要写成标题或编号列表，要像真人在讲：
1. 先让学生“在脑子里看见一个画面”，用一两个具体、生动的场景把目标词的核心感觉勾出来。
2. 点明它的核心意思，用一句话说清它到底在表达什么。
3. 讲它在日常生活里的口语用法，自然嵌入两三个简短、真实的例子（用“比如……”这类方式）。
4. 说明“什么时候别用这个词”，点出它的语域、语气或搭配限制，以及外国学生常犯的误解。
${comparisonCount ? '5. 逐一对比上面每一个词：先给每个词一个不同的画面，再讲它的核心、常用搭配和典型例子，最后点明它和目标词的关键差别。\n' : ''}${comparisonCount ? '6' : '5'}. 最后给一个判断用哪个的两条标准（什么时候用目标词、什么时候用对比词），并用一句“最安全、几乎不会错”的说法作为退路。

要求：
- explanationZh 必须是连续的口语讲解：不要标题、不要编号、不要换行、不要中英混排（西班牙语只出现在 distinctionsEs 里）。
- 画面要具体、有对比；不要罗列字典义项，也不要编造词源或离题的文化考据。
- 例子里请自然重复出现目标词和对比词，方便学生记住搭配。
- 必须覆盖上面列出的每一个对比词，一个都不要漏。
- ${lengthHint}
- 语言自然、口语化，适合直接朗读。

另外：
- huamianZh：用一句 20 到 30 个汉字，凝练概括目标词在你脑海里呈现的画面。
- distinctionsEs：用 2 到 4 句自然、中性的西班牙语，总结目标词与对比词最重要的语用差异，方便快速回顾。

只返回符合 schema 的 JSON。`;
}

async function responseError(response: Response): Promise<Error> {
  let detail = '';
  try {
    const payload = await response.json() as unknown;
    if (isRecord(payload) && isRecord(payload.error)) detail = nonEmptyString(payload.error.message) ?? '';
  } catch { /* El estado HTTP sigue siendo útil. */ }
  const safeDetail = sanitizeOpenRouterErrorDetail(detail);
  return new Error(`OpenRouter rechazó la explicación del tutor (${response.status})${safeDetail ? `: ${safeDetail}` : ''}`);
}

async function requestTutorExplanation(targetWord: string, targetPinyin: string, comparisonWords: string[], userQuery: string | undefined, model: string, apiKey: string): Promise<TutorExplanationRecord> {
  const maxTokens = Math.min(4500, 1400 + comparisonWords.length * 800);
  const response = await timedFetch(`${API_BASE}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey.trim()}`, 'Content-Type': 'application/json', 'X-Title': 'Mo Reader' },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: buildTutorPrompt(targetWord, targetPinyin, comparisonWords, userQuery) }],
      temperature: 0.4,
      ...nonReasoningCompletion(maxTokens),
      response_format: { type: 'json_schema', json_schema: { name: 'mo_reader_tutor_explanation', strict: true, schema: TUTOR_SCHEMA } },
      provider: { require_parameters: true },
    }),
  });
  if (!response.ok) throw await responseError(response);
  const payload = await response.json() as unknown;
  if (!isRecord(payload) || !Array.isArray(payload.choices) || !isRecord(payload.choices[0]) || !isRecord(payload.choices[0].message)) throw new Error('OpenRouter devolvió una explicación del tutor incompleta.');
  const content = nonEmptyString(payload.choices[0].message.content);
  if (!content) throw new Error('OpenRouter no devolvió la explicación del tutor.');
  let raw: unknown;
  try { raw = JSON.parse(content) as unknown; } catch { throw new Error('OpenRouter devolvió JSON inválido al generar la explicación del tutor.'); }
  return parseTutorExplanation(raw, { targetWord, targetPinyin, comparisonWords, userQuery, model, usage: payload.usage });
}

export async function generateTutorExplanation(targetWord: string, targetPinyin: string, comparisonWords: string[], userQuery: string | undefined, settings: AiSettings, apiKey: string): Promise<TutorExplanationRecord> {
  if (!apiKey.trim()) throw new Error('Configura la API key de OpenRouter en IA y voz.');
  const primaryModel = settings.openRouterContextModel || settings.openRouterWordModel;
  try {
    return await requestTutorExplanation(targetWord, targetPinyin, comparisonWords, userQuery, primaryModel, apiKey);
  } catch (primaryReason) {
    if (!settings.openRouterContextFallbackModel || settings.openRouterContextFallbackModel === primaryModel) throw primaryReason;
    return requestTutorExplanation(targetWord, targetPinyin, comparisonWords, userQuery, settings.openRouterContextFallbackModel, apiKey);
  }
}

// Texto que se locuta: el párrafo oral del tutor.
export function buildTutorSpeechText(record: Pick<TutorExplanationRecord, 'explanationZh'>): string {
  return record.explanationZh.trim();
}

export function measureAudioDuration(blob: Blob): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const audio = document.createElement('audio');
    audio.preload = 'metadata';
    const finish = (duration: number) => {
      audio.removeAttribute('src');
      audio.load();
      URL.revokeObjectURL(url);
      resolve(duration);
    };
    audio.addEventListener('loadedmetadata', () => finish(Number.isFinite(audio.duration) ? audio.duration : 0), { once: true });
    audio.addEventListener('error', () => finish(0), { once: true });
    audio.src = url;
    audio.load();
  });
}

export interface TutorAudioResult {
  audio: Blob;
  mimeType: string;
  durationSeconds: number;
  source: 'elevenlabs' | 'azure-speech' | 'external';
  voice?: string;
}

// Vía A: síntesis con el proveedor de voz activo (ElevenLabs con respaldo Azure).
export async function synthesizeTutorAudio(text: string, settings: AiSettings, secrets: AiSecrets, signal?: AbortSignal): Promise<TutorAudioResult> {
  if (!text.trim()) throw new Error('La explicación del tutor está vacía.');
  const generated = await synthesizePreferredChineseText(text, settings, secrets, signal);
  const durationSeconds = await measureAudioDuration(generated.audio);
  return { audio: generated.audio, mimeType: generated.audio.type || 'audio/mpeg', durationSeconds, source: generated.provider, voice: generated.voice };
}

const EXTERNAL_AUDIO_EXTENSION = /\.(mp3|m4a|wav|aac|ogg)$/i;
const EXTERNAL_AUDIO_MIME = /^audio\//i;

// Vía B: audio generado externamente (Edge TTS, CosyVoice, etc.) subido por el usuario.
export async function acceptExternalTutorAudio(file: File): Promise<TutorAudioResult> {
  if (file.size < 256) throw new Error('El archivo de audio está vacío o es demasiado pequeño.');
  if (!EXTERNAL_AUDIO_MIME.test(file.type) && !EXTERNAL_AUDIO_EXTENSION.test(file.name)) {
    throw new Error('Formato no admitido. Usa MP3, M4A o WAV.');
  }
  const durationSeconds = await measureAudioDuration(file);
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) throw new Error('El audio no informa una duración válida.');
  if (durationSeconds > 600) throw new Error('El audio supera los 10 minutos; usa una grabación más breve.');
  return { audio: file, mimeType: file.type || 'audio/mpeg', durationSeconds, source: 'external' };
}