/**
 * Rough token estimate used ONLY to refuse oversized prompts before sending and to reserve worst-case spend.
 * 3.5 characters per token errs on the high side for English. Real counts come back from the provider and are what we log.
 */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 3.5);
}

export function costUsd(
  inputTokens: number,
  outputTokens: number,
  price: { inputUsdPerMillion: number; outputUsdPerMillion: number },
): number {
  return (inputTokens * price.inputUsdPerMillion + outputTokens * price.outputUsdPerMillion) / 1_000_000;
}
