import type { ModelClient, ModelError } from "@/lib/ai/types";
import { SeoDraft } from "@/schemas/seo/draft";
import { SeoKnownFailure } from "../failure";
import type { DraftRequest, SeoDrafter } from "../ports";
import { buildSystemPrompt, buildUserInput, PROMPT_VERSION } from "./prompt";

/** Same duck-type check Engine 2 uses: engines may not import the class as a value. */
const isModelError = (e: unknown): e is ModelError => e instanceof Error && e.name === "ModelError" && "kind" in e;

export type RunUsage = { calls: number; costUsd: number; inputTokens?: number; outputTokens?: number };

/**
 * The real drafter: one structured call to the shared model client per attempt. The cheap model (role "light", Luna)
 * answers the first attempts; the strong model (role "writer", Terra) only the last one. The client enforces size,
 * run budget, the shared monthly cap, spacing, retries and writes the usage row (stage e3_seo).
 * Whatever the model returns is only a draft: Engine 3's own checks decide whether it is used.
 */
export function createModelDrafter(a: { client: ModelClient; config: import("@/lib/config/engine-3").SeoConfig; runUsage?: (runId: string) => Promise<RunUsage> }): SeoDrafter {
  const system = buildSystemPrompt(a.config);
  return {
    id: `model-p${PROMPT_VERSION}`,
    ready: true,
    async draft(req: DraftRequest) {
      try {
        const r = await a.client.call({
          stage: "e3_seo",
          role: req.tier === "primary" ? "light" : "writer",
          system,
          input: buildUserInput(req),
          schema: SeoDraft,
          schemaName: "seo_draft",
          ceiling: a.config.limits.modelCalls.e3_seo,
          runId: req.runId,
          reasoningEffort: "low",
        });
        return { draft: r.output, meta: { models: [r.usage.model], tokens: { input: r.usage.inputTokens, output: r.usage.outputTokens }, costUsd: r.usage.costUsd } };
      } catch (e) {
        if (!isModelError(e)) throw e;
        // Output that could not be used: money was spent, so it counts as an attempt. The checks report it and the next attempt can fix it.
        if (e.kind === "schema_invalid" || e.kind === "truncated") return { draft: { unusable: e.kind, detail: e.message }, meta: { models: [], tokens: { input: 0, output: 0 }, costUsd: 0 } };
        // Spend that could not be recorded is invisible to both budgets, so it must never be retried by itself.
        throw new SeoKnownFailure(/usage log/i.test(e.message) ? "usage_log" : e.kind, e.message);
      }
    },
    ...(a.runUsage ? { runUsage: a.runUsage } : {}),
  };
}
