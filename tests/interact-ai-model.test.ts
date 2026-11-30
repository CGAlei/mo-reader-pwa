import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_AI_SETTINGS, EMPTY_AI_SECRETS } from '../src/domain/enrichment';
import { correctInteractSentence, replyInteract } from '../src/services/interact-ai';

const CORRECTION_PAYLOAD = {
  intent: 'practice',
  issues: [],
  variants: [
    { id: 'clear', label: '简洁自然', text: '你好。', pinyin: 'nǐ hǎo', edits: [] },
  ],
};

const REPLY_PAYLOAD = { zh: '你好！', es: '¡Hola!', challengeZh: '你能用“你好”打个招呼吗？', challengeEs: '¿Podés saludar con 你好?' };

function jsonResponse(payload: unknown, usage: Record<string, unknown> = { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150, cost: 0.0003 }): Response {
  return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(payload) } }], usage }), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

function errorResponse(): Response {
  return new Response('{}', { status: 500, headers: { 'Content-Type': 'application/json' } });
}

const secrets = { ...EMPTY_AI_SECRETS, openRouterApiKey: 'test-key' };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('modelos explícitos de Interact', () => {
  it('usa solo el modelo elegido para corregir', async () => {
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => jsonResponse(CORRECTION_PAYLOAD));
    vi.stubGlobal('fetch', fetchMock);

    const result = await correctInteractSentence('你好', 'normal', DEFAULT_AI_SETTINGS, secrets, { model: 'tencent/hy3' });
    expect(result.model).toBe('tencent/hy3');
    expect(result.usage).toMatchObject({ promptTokens: 100, completionTokens: 50, totalTokens: 150, costUsd: 0.0003 });
    expect(result.value.variants[0].text).toBe('你好。');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetchMock.mock.calls[0][1]?.body as string) as { model: string };
    expect(body.model).toBe('tencent/hy3');
  });

  it('no cae al respaldo si el modelo elegido falla', async () => {
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => errorResponse());
    vi.stubGlobal('fetch', fetchMock);

    await expect(correctInteractSentence('你好', 'normal', DEFAULT_AI_SETTINGS, secrets, { model: 'tencent/hy3' })).rejects.toThrow(/rechazó/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('mantiene el respaldo cuando no se elige un modelo explícito', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(errorResponse())
      .mockResolvedValueOnce(jsonResponse(CORRECTION_PAYLOAD));
    vi.stubGlobal('fetch', fetchMock);

    const result = await correctInteractSentence('你好', 'normal', DEFAULT_AI_SETTINGS, secrets);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.model).toBe(DEFAULT_AI_SETTINGS.openRouterContextFallbackModel);
  });

  it('usa el modelo elegido para la respuesta', async () => {
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => jsonResponse(REPLY_PAYLOAD));
    vi.stubGlobal('fetch', fetchMock);

    const result = await replyInteract('你好', '你好。', [], 'teacher', DEFAULT_AI_SETTINGS, secrets, { model: 'moonshotai/kimi-k2.6' });
    expect(result.model).toBe('moonshotai/kimi-k2.6');
    expect(result.usage?.totalTokens).toBe(150);
    expect(result.value.zh).toBe('你好！');
    const body = JSON.parse(fetchMock.mock.calls[0][1]?.body as string) as { model: string; usage: { include: boolean } };
    expect(body.model).toBe('moonshotai/kimi-k2.6');
    expect(body.usage.include).toBe(true);
  });

  it('estima el costo con la tabla local cuando OpenRouter no lo informa', async () => {
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => jsonResponse(CORRECTION_PAYLOAD, { prompt_tokens: 1_000_000, completion_tokens: 0, total_tokens: 1_000_000 }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await correctInteractSentence('你好', 'normal', DEFAULT_AI_SETTINGS, secrets, { model: 'deepseek/deepseek-v4.1-flash' });
    expect(result.usage).toMatchObject({ totalTokens: 1_000_000, estimated: true });
    expect(result.usage?.costUsd).toBeCloseTo(0.13, 6);
  });
});
