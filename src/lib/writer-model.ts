import { loadWriterConfig, type WriterConfig } from "@/lib/config/engine-2";
import { getDb } from "@/lib/db/client";
import { collectionsFor } from "@/lib/db/collections";
import { getRuntimeSettings } from "@/lib/db/settings";
import { MongoUsageStore } from "@/lib/db/usage.repo";
import { azureEnvSchema, readEnv } from "@/lib/env";
import { SpendMeter } from "@/lib/spend/meter";
import { AzureModelClient, type ModelClientDeps } from "@/lib/ai/client";
import { createAzureTransport } from "@/lib/ai/azure-transport";
import type { ModelClient, ModelTransport } from "@/lib/ai/types";
import type { UsageStore } from "@/lib/spend/types";

/**
 * Engine 2's own model client wiring: Engine 2's limits, pricing, retries and budget; never Engine 1's.
 * The Terra deployment serves both roles, so a stray "light" call could never reach Engine 1's model.
 */
export function buildWriterClientDeps(a: {
  config: WriterConfig;
  transport: ModelTransport;
  usage: UsageStore;
  spend: SpendMeter;
  writerDeployment: string;
}): ModelClientDeps {
  const { limits, site } = a.config;
  const price = limits.pricing.writer;
  return {
    transport: a.transport,
    usage: a.usage,
    spend: a.spend,
    siteId: site.siteId,
    deployments: { light: a.writerDeployment, writer: a.writerDeployment },
    pricing: { verified: limits.pricing.verified, source: limits.pricing.source, light: price, writer: price },
    retries: limits.retries,
    minGapSeconds: limits.spacing.minGapSeconds,
    runBudget: { maxModelCalls: limits.runBudget.maxModelCalls, maxCostUsd: limits.runBudget.maxCostUsd },
    timeoutMs: limits.requestTimeoutMs,
  };
}

/** Call at the start of EVERY workflow step that needs the model, so the spend cap is re-read from the database. */
export async function createWriterModelClient(): Promise<{ client: ModelClient; config: WriterConfig; spend: SpendMeter; usage: MongoUsageStore }> {
  const config = loadWriterConfig();
  const env = readEnv(azureEnvSchema);
  const cols = collectionsFor(await getDb());
  const siteId = config.site.siteId;
  const usage = new MongoUsageStore(cols.usageLogs, siteId);
  const spend = new SpendMeter({ store: usage, getCapUsd: async () => (await getRuntimeSettings(cols.config, siteId)).monthlySpendCapUsd });
  const transport = createAzureTransport({
    endpoint: env.AZURE_OPENAI_ENDPOINT,
    apiKey: env.AZURE_OPENAI_API_KEY,
    onFallback: (deployment, reason) => console.warn(`[ai] ${deployment}: strict json_schema rejected, using json_object (${reason})`),
  });
  const client = new AzureModelClient(buildWriterClientDeps({ config, transport, usage, spend, writerDeployment: env.MODEL_WRITER }));
  return { client, config, spend, usage };
}
