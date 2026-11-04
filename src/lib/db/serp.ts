import { loadEngine1Config } from "@/lib/config/engine-1";
import { getDb } from "@/lib/db/client";
import { collectionsFor } from "@/lib/db/collections";
import { MongoSerpStore } from "@/lib/db/serp.repo";
import { getRuntimeSettings } from "@/lib/db/settings";
import { readEnv, serpEnvSchema } from "@/lib/env";
import { SerpGateway, createSearchAdapter } from "@/tools/serp";

/**
 * Wiring for Engine 1 functions. Call it at the start of EVERY Inngest step that needs SERP, so the
 * caps from the database are re-read each time (raising a cap with `npm run settings:set` takes effect at once).
 * It does not check the pause switch: the function's first step does that.
 */
export async function createSerpGateway(): Promise<{ gateway: SerpGateway; store: MongoSerpStore }> {
  const config = loadEngine1Config();
  const cols = collectionsFor(await getDb());
  const settings = await getRuntimeSettings(cols.config, config.site.siteId);
  const store = new MongoSerpStore(cols, config.site.siteId);
  const gateway = new SerpGateway({
    adapter: createSearchAdapter(readEnv(serpEnvSchema)),
    store,
    config: {
      siteId: config.site.siteId,
      country: config.site.country,
      language: config.site.language,
      limits: config.limits.serp,
      runCap: config.limits.runBudget.maxSerpCalls,
      weeklyCap: settings.weeklySerpCallCap,
      monthlyCap: settings.monthlySerpCallCap,
    },
  });
  return { gateway, store };
}