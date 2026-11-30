import type { ModelError } from "@/lib/ai/types";

/** Engines may only import TYPES from src/lib/ai, so a model error is recognised by its name (same approach as Engine 1). */
export const isModelError = (e: unknown): e is ModelError => e instanceof Error && e.name === "ModelError" && "kind" in e;

export type UsageSummary = { calls: number; inputTokens: number; outputTokens: number; costUsd: number; models: string[] };

export const emptyUsage = (): UsageSummary => ({ calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, models: [] });

export function addUsage(into: UsageSummary, u: { model: string; inputTokens: number; outputTokens: number; costUsd: number }): void {
  into.calls += 1;
  into.inputTokens += u.inputTokens;
  into.outputTokens += u.outputTokens;
  into.costUsd += u.costUsd;
  if (!into.models.includes(u.model)) into.models.push(u.model);
}
