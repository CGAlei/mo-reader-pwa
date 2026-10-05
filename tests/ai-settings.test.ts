import { describe, expect, it } from 'vitest';
import { normalizeAiSettings } from '../src/services/ai-settings';

describe('AI settings migration', () => {
  it('separates the previous models into words and context without losing either choice', () => {
    const settings = normalizeAiSettings({
      version: 1,
      openRouterModel: 'qwen/qwen3.8-flash',
      openRouterFallbackModel: 'openai/gpt-4o-mini',
      azureRegion: 'eastus',
      azureVoice: 'zh-CN-Yunxi:DragonHDFlashLatestNeural',
      azureStyle: 'chat',
      azureSpeed: 1,
      credentialStorage: 'device',
    });

    expect(settings).toMatchObject({
      version: 3,
      openRouterWordModel: 'deepseek/deepseek-v4.1-flash',
      openRouterWordFallbackModel: 'tencent/hy3',
      openRouterContextModel: 'deepseek/deepseek-v4.1-flash',
      openRouterContextFallbackModel: 'tencent/hy3',
    });
  });

  it('preserves supported selections and replaces a model removed for forced reasoning', () => {
    const settings = normalizeAiSettings({
      version: 2,
      openRouterWordModel: 'openai/gpt-4.1-mini',
      openRouterWordFallbackModel: '',
      openRouterContextModel: 'qwen/qwen3.8-max-0902',
      openRouterContextFallbackModel: 'qwen/qwen3.8-flash',
    });

    expect(settings.openRouterWordModel).toBe('deepseek/deepseek-v4.1-flash');
    expect(settings.openRouterWordFallbackModel).toBe('');
    expect(settings.openRouterContextModel).toBe('deepseek/deepseek-v4.1-flash');
    expect(settings.openRouterContextFallbackModel).toBe('tencent/hy3');
    expect(settings.version).toBe(3);
    expect(settings.elevenLabsModel).toBe('eleven_v4');
    expect(settings.elevenLabsProfile).toBe('teacher');
  });

  it('preserves v3 and migrates the old expressive preset to Natural humano', () => {
    const settings = normalizeAiSettings({ version: 3, elevenLabsModel: 'eleven_v3', elevenLabsProfile: 'expressive' });
    expect(settings.elevenLabsModel).toBe('eleven_v3');
    expect(settings.elevenLabsProfile).toBe('natural');
  });
});
