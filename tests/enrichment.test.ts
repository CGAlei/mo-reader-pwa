import { describe, expect, it } from 'vitest';
import { buildChineseTtsText, DEFAULT_AI_SETTINGS, isCompactChineseParagraph, maskSecret, type WordInsight } from '../src/domain/enrichment';
import { LINGUISTICS_SCHEMA, parseLinguistics, sanitizeOpenRouterErrorDetail } from '../src/services/openrouter';

describe('AI and TTS settings', () => {
  it('usa los proveedores económicos acordados por defecto', () => {
    expect(DEFAULT_AI_SETTINGS.openRouterWordModel).toBe('deepseek/deepseek-v4.1-flash');
    expect(DEFAULT_AI_SETTINGS.openRouterWordFallbackModel).toBe('tencent/hy3');
    expect(DEFAULT_AI_SETTINGS.openRouterContextModel).toBe('deepseek/deepseek-v4.1-flash');
    expect(DEFAULT_AI_SETTINGS.openRouterContextFallbackModel).toBe('tencent/hy3');
    expect(DEFAULT_AI_SETTINGS.azureVoice).toBe('zh-CN-Yunxi:DragonHDFlashLatestNeural');
    expect(DEFAULT_AI_SETTINGS.azureStyle).toBe('chat');
    expect(DEFAULT_AI_SETTINGS.azureSpeed).toBe(1);
  });

  it('nunca expone una clave completa al mostrar su estado', () => {
    expect(maskSecret('sk-or-v1-abcdefghijklmnop')).toBe('••••••••••••mnop');
    expect(maskSecret('')).toBe('Sin configurar');
  });

  it('acepta solamente una explicación china compacta y sin saltos', () => {
    expect(isCompactChineseParagraph('这个词表示动作持续进行，在日常口语里很常见，语气自然，值得优先记住；需要强调过程时可以直接使用。')).toBe(true);
    expect(isCompactChineseParagraph('Esta explicación está escrita en español y no debe pasar el control automático.')).toBe(false);
    expect(isCompactChineseParagraph('这个词很常见。\n值得记住。')).toBe(false);
  });

  it('construye un guion TTS chino sin pinyin ni traducción española', () => {
    const insight: WordInsight = {
      version: 2,
      word: '进行',
      pinyin: 'jìnxíng',
      explanationZh: '这个词表示开始并持续做某件事，常用于比较正式的表达，日常交流也能听到，值得记住，口语里有时直接用“做”更自然。',
      examples: [{ zh: '会议正在进行。', pinyin: 'Huìyì zhèngzài jìnxíng.' }, { zh: '我们继续进行讨论。', pinyin: 'Wǒmen jìxù jìnxíng tǎolùn.' }],
      usage: { frequency: 'frecuente', memorize: true, preferredAlternativeZh: '做' },
      generation: { provider: 'openrouter', model: 'qwen/qwen3-8b', promptVersion: 2, generatedAt: '2026-09-01T00:00:00.000Z' },
    };
    const script = buildChineseTtsText(insight);
    expect(script).toContain('会议正在进行');
    expect(script).not.toContain('Huìyì');
    expect(script).not.toContain('español');
  });

  it('normaliza clasificación y evita relacionar una palabra consigo misma', () => {
    const metadata = parseLinguistics({
      partOfSpeech: ['verb', 'noun'],
      semanticTags: ['cambio', 'economía', 'cambio'],
      relatedWords: [{ word: '恢复', type: 'synonym' }, { word: '复苏', type: 'synonym' }, { word: '恢复', type: 'synonym' }],
    }, 'qwen/qwen3-8b', { prompt_tokens: 20, completion_tokens: 10, cost: 0.001 }, '复苏');
    expect(metadata.partOfSpeech).toEqual(['verb', 'noun']);
    expect(metadata.semanticTags).toEqual(['cambio', 'economía']);
    expect(metadata.relatedWords).toEqual([{ word: '恢复', type: 'synonym' }]);
    expect(metadata.generation?.costUsd).toBe(0.001);
  });

  it('usa un esquema compatible y oculta credenciales en errores del proveedor', () => {
    expect(JSON.stringify(LINGUISTICS_SCHEMA)).not.toContain('uniqueItems');
    expect(sanitizeOpenRouterErrorDetail('Invalid schema Bearer sk-or-v1-supersecretcredential123')).toBe('Invalid schema Bearer [oculto]');
  });
});
