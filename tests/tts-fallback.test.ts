import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_AI_SETTINGS, EMPTY_AI_SECRETS } from '../src/domain/enrichment';
import { synthesizePreferredChineseText } from '../src/services/tts-fallback';

afterEach(() => vi.unstubAllGlobals());

const settings = {
  ...DEFAULT_AI_SETTINGS,
  elevenLabsVoiceId: 'eleven-voice',
  elevenLabsVoiceName: 'Voz Eleven',
  azureRegion: 'eastus',
  azureVoice: 'zh-CN-YunxiNeural',
};
const secrets = { ...EMPTY_AI_SECRETS, elevenLabsApiKey: 'eleven-key', azureSpeechApiKey: 'azure-key' };

describe('preferred TTS coordinator', () => {
  it('uses ElevenLabs first and does not call Azure when it succeeds', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(new Uint8Array(300), { status: 200, headers: { 'content-type': 'audio/mpeg' } }));
    vi.stubGlobal('fetch', fetchMock);
    const result = await synthesizePreferredChineseText('中文内容。', settings, secrets);
    expect(result.provider).toBe('elevenlabs');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain('elevenlabs.io');
  });

  it('uses Azure only after an ElevenLabs failure', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ detail: { status: 'rate_limited', message: 'limit' } }), { status: 429, headers: { 'content-type': 'application/json' } }))
      .mockResolvedValueOnce(new Response(new Uint8Array(300), { status: 200, headers: { 'content-type': 'audio/mpeg' } }));
    vi.stubGlobal('fetch', fetchMock);
    const result = await synthesizePreferredChineseText('中文内容。', settings, secrets);
    expect(result.provider).toBe('azure-speech');
    expect(result.fallbackReason).toMatch(/límite temporal/);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1][0])).toContain('tts.speech.microsoft.com');
  });
});
