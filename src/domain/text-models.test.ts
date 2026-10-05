import { describe, expect, it } from 'vitest';
import { formatModelPrice, getTextModel, TEXT_MODELS } from './text-models';

describe('text model catalog', () => {
  it('contains only the five prompt candidates in the agreed order', () => {
    expect(TEXT_MODELS.map((model) => model.id)).toEqual([
      'deepseek/deepseek-v4.1-flash',
      'tencent/hy3',
      'minimax/minimax-m3',
      'moonshotai/kimi-k2.6',
      'xiaomi/mimo-v2.6-flash',
    ]);
    expect(getTextModel('z-ai/glm-5.3-flash')).toBeUndefined();
    expect(getTextModel('qwen/qwen3.8-flash')).toBeUndefined();
    expect(getTextModel('openai/gpt-4o-mini')).toBeUndefined();
  });

  it('keeps model ids unique', () => {
    expect(new Set(TEXT_MODELS.map((model) => model.id)).size).toBe(TEXT_MODELS.length);
  });

  it('formats comparable input and output prices', () => {
    const model = getTextModel('tencent/hy3');
    expect(model && formatModelPrice(model)).toBe('$0.083 entrada · $0.33 salida por 1 M de tokens');
  });
});
