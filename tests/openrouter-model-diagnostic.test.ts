import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_AI_SETTINGS } from '../src/domain/enrichment';
import { testConfiguredOpenRouterModels } from '../src/services/openrouter';

afterEach(() => vi.unstubAllGlobals());

function completion(content: string, reasoningTokens = 0): Response {
  return new Response(JSON.stringify({
    choices: [{ message: { content } }],
    usage: { completion_tokens_details: { reasoning_tokens: reasoningTokens } },
  }), { status: 200, headers: { 'content-type': 'application/json' } });
}

describe('OpenRouter model diagnostic', () => {
  it('checks structured words and plain content with reasoning disabled', async () => {
    const settings = {
      ...DEFAULT_AI_SETTINGS,
      openRouterWordFallbackModel: '',
      openRouterContextModel: DEFAULT_AI_SETTINGS.openRouterWordModel,
      openRouterContextFallbackModel: '',
    };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(completion('{"text":"正常"}'))
      .mockResolvedValueOnce(completion('正常'));
    vi.stubGlobal('fetch', fetchMock);
    await expect(testConfiguredOpenRouterModels(settings, 'secret')).resolves.toHaveLength(2);
    const wordBody = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    const contentBody = JSON.parse(String(fetchMock.mock.calls[1][1]?.body));
    expect(wordBody.reasoning).toEqual({ enabled: false });
    expect(wordBody.response_format.type).toBe('json_object');
    expect(contentBody.reasoning).toEqual({ enabled: false });
    expect(contentBody).not.toHaveProperty('response_format');
  });

  it('rejects a model that spends reasoning tokens anyway', async () => {
    const settings = { ...DEFAULT_AI_SETTINGS, openRouterWordFallbackModel: '', openRouterContextModel: '', openRouterContextFallbackModel: '' };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(completion('{"text":"正常"}', 12)));
    await expect(testConfiguredOpenRouterModels(settings, 'secret')).rejects.toThrow(/consumió 12 tokens de razonamiento/);
  });
});
