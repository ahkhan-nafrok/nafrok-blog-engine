import { findNeedingSeo } from "@/engines/seo/sweep";
import { loadSeoConfig } from "@/lib/config/engine-3";
import { makeSeoDeps } from "@/lib/seo-deps";
import { inngest } from "../client";
import { seoRequestedEvent } from "../seo-events";

/** Hourly safety net for lost events. Asks for at most 5 articles per hour so a backlog is worked off gently. */
const PER_SWEEP = 5;

export const seoSweep = inngest.createFunction(
  { id: "engine3-seo-sweep", concurrency: { limit: 1 }, retries: 1, triggers: [{ cron: "17 * * * *" }] },
  async ({ step }) => {
    const found = await step.run("find", async () => {
      const deps = await makeSeoDeps();
      const r = await findNeedingSeo({ source: deps.source, states: deps.states, settings: deps.settings, config: loadSeoConfig(), now: deps.now, drafterReady: deps.drafter.ready }, PER_SWEEP);
      return { skipped: r.skipped ?? null, articles: r.articles, at: deps.now().toISOString() };
    });
    if (found.articles.length) {
      await step.sendEvent("request-seo", found.articles.map((a) => seoRequestedEvent({ articleId: a.articleId, revision: a.currentRevision, at: new Date(found.at) })));
    }
    return { requested: found.articles.length, skipped: found.skipped };
  },
);
