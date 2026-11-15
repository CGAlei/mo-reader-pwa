import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_AI_SETTINGS } from '../src/domain/enrichment';
import { applyElevenLabsProfile, buildElevenLabsSpeechBody, buildSessionWordTimings, forcedAlignSessionAudio, getElevenLabsSubscription, listElevenLabsVoices, synthesizeContextualExplanation, synthesizeSessionWithAlignment, transcribeSessionAudio } from '../src/services/elevenlabs';

afterEach(() => vi.unstubAllGlobals());

describe('ElevenLabs v4 requests', () => {
  it('uses only the two voice settings supported by Eleven v4', () => {
    const body = buildElevenLabsSpeechBody('这是需要朗读的中文解释。', DEFAULT_AI_SETTINGS);
    expect(body).toEqual({
      text: '这是需要朗读的中文解释。',
      model_id: 'eleven_v4',
      voice_settings: { stability: 0.45, similarity_boost: 0.8 },
    });
    expect(body.voice_settings).not.toHaveProperty('style');
    expect(body.voice_settings).not.toHaveProperty('speed');
    expect(body.voice_settings).not.toHaveProperty('use_speaker_boost');
  });

  it('keeps every interpretation free of theatrical text tags', () => {
    expect(applyElevenLabsProfile('  中文解释。 ', 'neutral')).toBe('中文解释。');
    expect(applyElevenLabsProfile('中文解释。', 'teacher')).toBe('中文解释。');
    expect(applyElevenLabsProfile('中文解释。', 'natural')).toBe('中文解释。');
  });

  it('sends the selected ElevenLabs model without changing stored audio', () => {
    expect(buildElevenLabsSpeechBody('中文解释。', { ...DEFAULT_AI_SETTINGS, elevenLabsModel: 'eleven_v3' }).model_id).toBe('eleven_v3');
  });

  it('loads cloned voices without generating billable audio', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ voices: [{ voice_id: 'ryan-id', name: 'Ryan', category: 'cloned', preview_url: 'https://example.test/ryan.mp3' }] }), { status: 200, headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(listElevenLabsVoices('secret')).resolves.toEqual([{ voiceId: 'ryan-id', name: 'Ryan', category: 'cloned', previewUrl: 'https://example.test/ryan.mp3' }]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toContain('/v2/voices');
  });

  it('reads account credits without making a billable request', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      tier: 'starter', status: 'active', character_count: 1250, character_limit: 10000,
      next_character_count_reset_unix: 1_800_000_000, current_overage: { amount: '0' }, currency: 'usd',
    }), { status: 200, headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(getElevenLabsSubscription('secret')).resolves.toMatchObject({
      tier: 'starter', status: 'active', creditsUsed: 1250, creditsLimit: 10000, creditsRemaining: 8750,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain('/user/subscription');
  });

  it('explains an invalid API key without exposing it', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ detail: { status: 'invalid_api_key', message: 'Invalid API key: secret-value' } }), { status: 401, headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    const failure = await listElevenLabsVoices('secret-value').catch((reason: unknown) => reason);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toMatch(/inválida, está incompleta o fue desactivada/);
    expect((failure as Error).message).not.toContain('secret-value');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('distinguishes permission restrictions from an invalid API key', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ detail: { status: 'missing_permissions', message: 'Missing voices_read permission' } }), { status: 401, headers: { 'content-type': 'application/json' } })));
    await expect(listElevenLabsVoices('secret')).rejects.toThrow(/no tiene permiso para consultar las voces/);
  });

  it('rejects a non-audio response without saving it', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ unexpected: true }), { status: 200, headers: { 'content-type': 'application/json' } })));
    const settings = { ...DEFAULT_AI_SETTINGS, elevenLabsVoiceId: 'ryan-id' };
    await expect(synthesizeContextualExplanation('中文解释。', settings, 'secret')).rejects.toThrow(/sin un archivo de audio válido/);
  });

  it('reports a missing voice and never retries automatically', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ detail: { status: 'voice_not_found', message: 'Voice not found' } }), { status: 404, headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    const settings = { ...DEFAULT_AI_SETTINGS, elevenLabsVoiceId: 'deleted-id' };
    await expect(synthesizeContextualExplanation('中文解释。', settings, 'secret')).rejects.toThrow(/voz elegida ya no está disponible/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('reports request limits and never retries automatically', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ detail: { status: 'rate_limited', message: 'Too many requests' } }), { status: 429, headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    const settings = { ...DEFAULT_AI_SETTINGS, elevenLabsVoiceId: 'ryan-id' };
    await expect(synthesizeContextualExplanation('中文解释。', settings, 'secret')).rejects.toThrow(/límite temporal/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('converts forced-alignment words to the Mo Reader timing shape', () => {
    expect(buildSessionWordTimings({ characters: [], loss: 0.02, words: [{ text: '我们', start: 0.1, end: 0.5, loss: 0.02 }] })).toEqual([{ text: '我们', start: 0.1, end: 0.5 }]);
  });

  it('runs session TTS with timestamps and then forced alignment', async () => {
    const audioBase64 = btoa(String.fromCharCode(...new Uint8Array(300)));
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ audio_base64: audioBase64, alignment: { characters: [{ text: '我', start: 0, end: 0.2 }], normalized_alignment: {} } }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ characters: [{ text: '我', start: 0, end: 0.2 }], words: [{ text: '我们', start: 0, end: 0.5, loss: 0.01 }], loss: 0.01 }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const settings = { ...DEFAULT_AI_SETTINGS, elevenLabsVoiceId: 'voice-1' };
    const timed = await synthesizeSessionWithAlignment('我们学习。', settings, 'secret');
    const alignment = await forcedAlignSessionAudio(timed.audio, '我们学习。', 'secret');
    expect(timed.audio.size).toBeGreaterThan(256);
    expect(alignment.words[0]).toMatchObject({ text: '我们', start: 0, end: 0.5 });
    expect(fetchMock.mock.calls[0][0]).toContain('/with-timestamps');
    expect(fetchMock.mock.calls[0][0]).toContain('output_format=mp3_24000_48');
    expect(fetchMock.mock.calls[1][0]).toContain('/forced-alignment');
  });

  it('transcribes uploaded Chinese audio with word timestamps', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      language_code: 'zho',
      language_probability: 0.99,
      text: '我们学习中文。',
      words: [
        { text: '我们', start: 0.1, end: 0.5, type: 'word' },
        { text: '学习', start: 0.5, end: 0.9, type: 'word' },
        { text: '中文。', start: 0.9, end: 1.4, type: 'word' },
      ],
    }), { status: 200, headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(transcribeSessionAudio(new Blob([new Uint8Array(300)], { type: 'audio/mpeg' }), 'secret')).resolves.toEqual({
      languageCode: 'zho',
      languageProbability: 0.99,
      text: '我们学习中文。',
      words: [
        { text: '我们', start: 0.1, end: 0.5 },
        { text: '学习', start: 0.5, end: 0.9 },
        { text: '中文。', start: 0.9, end: 1.4 },
      ],
    });
    expect(fetchMock.mock.calls[0][0]).toContain('/speech-to-text');
    const form = fetchMock.mock.calls[0][1]?.body as FormData;
    expect(form.get('model_id')).toBe('scribe_v2');
    expect(form.get('language_code')).toBe('zho');
    expect(form.get('timestamps_granularity')).toBe('word');
  });

  it('preserves transcription text when word timestamps are absent so alignment can be used as fallback', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      language_code: 'zho', text: '只有文字', words: [],
    }), { status: 200, headers: { 'content-type': 'application/json' } })));
    await expect(transcribeSessionAudio(new Blob([new Uint8Array(300)], { type: 'audio/mpeg' }), 'secret'))
      .resolves.toMatchObject({ text: '只有文字', words: [] });
  });
});
