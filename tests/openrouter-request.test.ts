import { describe, expect, it } from 'vitest';
import { nonReasoningCompletion } from '../src/services/openrouter-request';

describe('OpenRouter request options', () => {
  it('disables reasoning and reserves the completion budget for visible output', () => {
    expect(nonReasoningCompletion(1500)).toEqual({
      reasoning: { enabled: false },
      max_tokens: 1500,
    });
  });
});
