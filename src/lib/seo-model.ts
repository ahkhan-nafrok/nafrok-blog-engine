import { createModelDrafter, type RunUsage } from "@/engines/seo/draft/model";
import type { SeoBudget, SeoDrafter } from "@/engines/seo/ports";
import { createAzureTransport } from "@/lib/ai/azure-transport";
import { AzureModelClient } from "@/lib/ai/client";
import type { SeoConfig } from "@/lib/config/engine-3";
import { getDb } from "@/lib/db/client";
import { getRuntimeSettings } from "@/lib/db/settings";
import { MongoUsageStore } from "@/lib/db/usage.repo";
import { azureEnvSchema, readEnv } from "@/lib/env";
import type { RuntimeSettings } from "@/schemas/runtime-settings";
import type { UsageLogDoc } from "@/schemas/usage-log";
import { SpendMeter, startOfMonthUtc } from "@/lib/spend/meter";

/**
 * Engine 3's own model client: its prices, retries, spacing, run budget and timeout (config/engine-3/limits.json), never Engine 1's or 2's.
 * Luna (MODEL_LIGHT) answers the primary attempts, Terra (MODEL_WRITER) the one escalation.
 * Shared with the other engines only: the Azure env, the usage log and the monthly spend cap.
 * Built fresh for every workflow step so the cap and the spend are re-read from the database.
 */
export async function createSeoModel(config: SeoConfig, now: () => Date): Promise<{ drafter: SeoDrafter; budget: SeoBudget }> {
  const env = readEnv(azureEnvSchema);
  // Only the two shared collections Engine 3 may touch (the usage log and the spend-cap setting); never articles or topics.
  const db = await getDb();
  const usageLogs = db.collection<UsageLogDoc>("usageLogs");
  const settings = db.collection<RuntimeSettings>("config");
  const siteId = config.site.siteId;
  const usage = new MongoUsageStore(usageLogs, siteId);
  const spend = new SpendMeter({ store: usage, getCapUsd: async () => (await getRuntimeSettings(settings, siteId)).monthlySpendCapUsd });
  const l = config.limits;
  const transport = createAzureTransport({
    endpoint: env.AZURE_OPENAI_ENDPOINT,
    apiKey: env.AZURE_OPENAI_API_KEY,
    onFallback: (deployment, reason) => console.warn(`[ai] ${deployment}: strict json_schema rejected, using json_object (${reason})`),
  });
  const client = new AzureModelClient({
    transport,
    usage,
    spend,
    siteId,
    deployments: { light: env.MODEL_LIGHT, writer: env.MODEL_WRITER },
    pricing: { verified: l.pricing.verified, source: l.pricing.source, light: l.pricing.primary, writer: l.pricing.escalation },
    retries: l.retries,
    minGapSeconds: l.spacing.minGapSeconds,
    // The shared client counts every provider try (a retried 429 is a row), so it gets headroom over the planned attempts; the dollar cap is the real limit.
    runBudget: { maxModelCalls: l.runBudget.maxModelCalls * (l.retries.maxAttempts), maxCostUsd: l.runBudget.maxCostUsd },
    timeoutMs: l.requestTimeoutMs,
  });
  const runUsage = async (runId: string): Promise<RunUsage> => {
    return usage.runUsage(runId);
  };
  return {
    drafter: createModelDrafter({ client, config, runUsage }),
    // Engine 3's own sub-budget: only the e3_seo rows of this month in the shared usage log.
    budget: {
      monthToDateUsd: async () => {
        const rows = await usage.byStageSince(startOfMonthUtc(now()));
        return rows.filter((r) => r.stage === "e3_seo").reduce((s, r) => s + r.costUsd, 0);
      },
    },
  };
}
