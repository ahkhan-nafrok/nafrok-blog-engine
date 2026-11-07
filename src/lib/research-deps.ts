import type { DepsFactory } from "@/engines/research/phase-a/ports";
import { createModelClient } from "@/lib/ai/factory";
import { loadEngine1Config } from "@/lib/config/engine-1";
import { getDb } from "@/lib/db/client";
import { collectionsFor } from "@/lib/db/collections";
import { MongoResearchStore } from "@/lib/db/research.repo";
import { createSerpGateway } from "@/lib/db/serp";
import { getRuntimeSettings } from "@/lib/db/settings";
import { HttpFeedReader } from "@/tools/feeds/reader";
import { PoliteHttp } from "@/tools/http/polite";
import { HttpSitemapReader } from "@/tools/sitemap/reader";

/**
 * Wiring for the weekly research run (Inngest function and local runner). Called at the start of EVERY step,
 * so the pause switch, the SERP caps and the spend cap are re-read from the database each time.
 */
export const makeResearchDeps: DepsFactory = async () => {
  const config = loadEngine1Config();
  const siteId = config.site.siteId;
  const cols = collectionsFor(await getDb());
  const [{ gateway, store: serpStore }, { client, spend, usage }] = await Promise.all([createSerpGateway(), createModelClient()]);
  const http = new PoliteHttp(config.limits.webFetch);
  return {
    config,
    store: new MongoResearchStore(cols, siteId),
    serp: gateway,
    serpUsage: serpStore,
    model: client,
    spend,
    usage,
    isPaused: async () => (await getRuntimeSettings(cols.config, siteId)).engine1Paused,
    readers: { sitemap: new HttpSitemapReader(http), feeds: new HttpFeedReader(http) },
    now: () => new Date(),
  };
};
