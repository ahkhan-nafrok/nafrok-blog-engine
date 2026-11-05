import { loadEngine1Config } from "@/lib/config/engine-1";
import { getDb } from "@/lib/db/client";
import { collectionsFor } from "@/lib/db/collections";
import { getRuntimeSettings } from "@/lib/db/settings";
import { MongoUsageStore } from "@/lib/db/usage.repo";
import { azureEnvSchema, readEnv } from "@/lib/env";
import { SpendMeter } from "@/lib/spend/meter";
import { AzureModelClient } from "./client";
import { createAzureTransport } from "./azure-transport";
import type { ModelClient } from "./types";

/**
 * Wiring for Engine 1 functions. Call it at the start of EVERY Inngest step that needs a model, so the spend cap
 * is re-read from the database each time. It does not check the pause switch: the function's first step does that.
 */
export async function createModelClient(): Promise<{
  client: ModelClient;
  spend: SpendMeter;
  usage: MongoUsageStore;
}> {
  const config = loadEngine1Config();
  const env = readEnv(azureEnvSchema);
  const cols = collectionsFor(await getDb());
  const siteId = config.site.siteId;
  const usage = new MongoUsageStore(cols.usageLogs, siteId);
  const spend = new SpendMeter({
    store: usage,
    getCapUsd: async () => (await getRuntimeSettings(cols.config, siteId)).monthlySpendCapUsd,
  });
  const client = new AzureModelClient({
    transport: createAzureTransport({
      endpoint: env.AZURE_OPENAI_ENDPOINT,
      apiKey: env.AZURE_OPENAI_API_KEY,
      onFallback: (deployment, reason) =>
        console.warn(`[ai] ${deployment}: strict json_schema rejected, using json_object (${reason})`),
    }),
    usage,
    spend,
    siteId,
    deployments: { light: env.MODEL_LIGHT, writer: env.MODEL_WRITER },
    pricing: config.limits.pricing,
    retries: config.limits.retries,
    minGapSeconds: config.limits.spacing.minGapSeconds,
    runBudget: {
      maxModelCalls: config.limits.runBudget.maxModelCalls,
      maxCostUsd: config.limits.runBudget.maxCostUsd,
    },
  });
  return { client, spend, usage };
}
