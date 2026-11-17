import type { BriefDepsFactory } from "@/engines/research/phase-b/types";
import { createModelClient } from "@/lib/ai/factory";
import { loadEngine1Config } from "@/lib/config/engine-1";
import { MongoBriefStore } from "@/lib/db/brief.repo";
import { getDb } from "@/lib/db/client";
import { collectionsFor } from "@/lib/db/collections";
import { createSerpGateway } from "@/lib/db/serp";
import { getRuntimeSettings } from "@/lib/db/settings";
import { HttpHeadingReader } from "@/tools/headings/reader";
import { PoliteHttp } from "@/tools/http/polite";

/**
 * Wiring for the topic brief (Inngest function and local runner). Called at the start of EVERY step, so the pause
 * switch, the SERP caps and the spend cap are re-read from the database each time. Phase B shares the weekly and
 * monthly SERP caps and the monthly spend cap with Phase A.
 */
export const makeBriefDeps: BriefDepsFactory = async () => {
  const config = loadEngine1Config();
  const siteId = config.site.siteId;
  const cols = collectionsFor(await getDb());
  const [{ gateway }, { client }] = await Promise.all([createSerpGateway(), createModelClient()]);
  const http = new PoliteHttp(config.limits.webFetch);
  return {
    config,
    store: new MongoBriefStore(cols, siteId),
    serp: gateway,
    model: client,
    headings: new HttpHeadingReader(http, { userAgent: config.limits.webFetch.userAgent, timeoutMs: config.limits.webFetch.timeoutMs }),
    isPaused: async () => (await getRuntimeSettings(cols.config, siteId)).engine1Paused,
    now: () => new Date(),
  };
};
