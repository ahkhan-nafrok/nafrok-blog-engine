/**
 * Pilot for M2: one small call per deployment through the REAL model client
 * (size check, spend cap, gap, retries, validation, usage log). Costs a fraction of a cent.
 *
 *   npm run model:smoke
 *
 * Needs a monthly spend cap in the database: npm run settings:set -- monthlySpendCapUsd=2
 */
import { z } from "zod";
import { createModelClient } from "@/lib/ai/factory";
import { ModelError } from "@/lib/ai/types";
import { loadEngine1Config } from "@/lib/config/engine-1";
import { closeClient } from "@/lib/db/client";
import { startOfMonthUtc } from "@/lib/spend/meter";

const Label = z.object({
  items: z.array(z.object({ id: z.string(), intent: z.enum(["informational", "commercial", "transactional", "navigational"]), relevance: z.number().int().min(1).max(5) })),
});

async function main(): Promise<void> {
  const cfg = loadEngine1Config();
  const { client, spend, usage } = await createModelClient();
  console.log("Pricing verified:", cfg.limits.pricing.verified, "(cost figures are estimates until true)");
  console.log("Spend before:", await spend.status());

  for (const role of ["light", "writer"] as const) {
    try {
      const r = await client.call({
        stage: "e1_label",
        role,
        system: "You label search keywords for a software agency. Return JSON only. Never invent numbers.",
        input: { audience: cfg.site.audienceSummary, keywords: [{ id: "k1", keyword: "erp for small business" }, { id: "k2", keyword: "free crm download" }] },
        schema: Label,
        schemaName: "label_batch",
        ceiling: cfg.limits.modelCalls.e1_label,
      });
      console.log(`\n${role}: OK`, r.usage, JSON.stringify(r.output));
    } catch (err) {
      if (err instanceof ModelError) {
        console.log(`\n${role}: ModelError kind=${err.kind} message=${err.message}`);
        if (err.kind === "budget") console.log("  hint: npm run settings:set -- monthlySpendCapUsd=2");
      } else throw err;
    }
  }
  console.log("\nSpend after:", await spend.status());
  console.log("By stage this month:", await usage.byStageSince(startOfMonthUtc(new Date())));
}

main()
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => closeClient());
