export function nonReasoningCompletion(maxTokens: number) {
  return {
    reasoning: { enabled: false },
    max_tokens: maxTokens,
  } as const;
}
