import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_AI_SETTINGS } from '../src/domain/enrichment';
import { generateReuseChineseText } from '../src/services/openrouter';

afterEach(() => vi.restoreAllMocks());

describe('OpenRouter para sesiones derivadas', () => {
  it('envía el modelo principal y el respaldo y conserva el modelo que respondió', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      model: 'openai/gpt-4o-mini',
      choices: [{ message: { content: '这是一个可以朗读的中文正文。' } }],
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    const progress: string[] = [];

    const result = await generateReuseChineseText('Escribe una historia.', {
      ...DEFAULT_AI_SETTINGS,
      openRouterContextModel: 'qwen/qwen3.8-flash',
      openRouterContextFallbackModel: 'openai/gpt-4o-mini',
    }, 'secret', (message) => progress.push(message));

    const request = fetchMock.mock.calls[0][1] as RequestInit;
    const body = JSON.parse(String(request.body)) as { models?: string[] };
    expect(body.models).toEqual(['qwen/qwen3.8-flash', 'openai/gpt-4o-mini']);
    expect(result.model).toBe('openai/gpt-4o-mini');
    expect(progress.at(-1)).toContain('openai/gpt-4o-mini');
  });

  it('explica un 429 como límite temporal del proveedor', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      error: { code: 429, message: 'Provider returned error' },
    }), { status: 429, headers: { 'Content-Type': 'application/json' } }));

    await expect(generateReuseChineseText('Escribe una historia.', DEFAULT_AI_SETTINGS, 'secret'))
      .rejects.toThrow('límite temporal');
  });
});
