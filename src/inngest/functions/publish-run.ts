import { createHash } from "node:crypto";
import { runPublish } from "@/engines/publish/publish";
import { makePublishDeps } from "@/lib/publish-deps";
import { inngest } from "../client";
import { EVENT_POST_CHANGED, EVENT_PUBLISH_REQUESTED, type PostChangedData } from "../publish-events";

const ARTICLE_ID = /^art_[0-9a-f-]{36}$/;

/**
 * Engine 4. Publishes one approved article. One at a time (concurrency 1). A repeated or late event is harmless: the
 * state claim lets a run start only for an approved (or due scheduled) article that no live run holds.
 * Known problems are recorded on Engine 4's own state ("held") and end the run normally; unknown errors are retried twice.
 * Engine 4 reads Engine 2/3 data and writes only its own pub* collections (plus the one slug-freeze write).
 */
export const publishRun = inngest.createFunction(
  { id: "engine4-publish", concurrency: { limit: 1 }, retries: 2, triggers: [{ event: EVENT_PUBLISH_REQUESTED }] },
  async ({ event, step }) => {
    const d = (event.data ?? {}) as { articleId?: unknown; mode?: unknown };
    if (typeof d.articleId !== "string" || !ARTICLE_ID.test(d.articleId) || (d.mode !== "now" && d.mode !== "scheduled")) return { outcome: "skipped", reason: "bad_event" } as const;
    const outcome = await runPublish(makePublishDeps, { run: (name, fn) => step.run(name, fn) as never }, { articleId: d.articleId, mode: d.mode, runKey: createHash("sha1").update(event.id ?? "").digest("hex").slice(0, 16) });
    if (outcome.outcome === "published") {
      const data: PostChangedData = { articleId: outcome.articleId, slug: outcome.slug, canonicalUrl: outcome.canonicalUrl, kind: "published", version: outcome.version };
      await step.sendEvent("post-changed", { id: `post-changed:${outcome.articleId}:published:${outcome.version}`, name: EVENT_POST_CHANGED, data });
    }
    return outcome;
  },
);
