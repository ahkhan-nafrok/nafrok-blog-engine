import { createHash } from "node:crypto";
import { runSeoPrepare } from "@/engines/seo/run";
import { loadSeoConfig } from "@/lib/config/engine-3";
import { makeSeoDeps } from "@/lib/seo-deps";
import { inngest } from "../client";
import { ENGINE2_ARTICLE_DRAFTED, EVENT_SEO_REQUESTED } from "../seo-events";

const ARTICLE_ID = /^art_[0-9a-f-]{36}$/;

/**
 * Engine 3. Prepares the SEO packet for one drafted article. Starts on Engine 2's "article drafted" announcement or on
 * "engine3/seo.requested" (sweeper or a button). One article at a time (concurrency 1). A repeated or late event is
 * harmless: the state claim lets a run start only when no live run holds the article and the revision is new to Engine 3.
 * Known problems are recorded on Engine 3's own state and end the run normally; unknown errors are retried twice.
 * Engine 3 reads Engine 1/2 data and writes only its own seo* collections.
 */
export const seoPrepare = inngest.createFunction(
  {
    id: "engine3-seo-prepare",
    concurrency: { limit: 1 },
    retries: 2,
    triggers: [{ event: ENGINE2_ARTICLE_DRAFTED }, { event: EVENT_SEO_REQUESTED }],
  },
  async ({ event, step }) => {
    const d = (event.data ?? {}) as { articleId?: unknown; revision?: unknown; status?: unknown; salt?: unknown; manual?: unknown };
    if (typeof d.articleId !== "string" || !ARTICLE_ID.test(d.articleId)) return { outcome: "skipped", reason: "bad_event" } as const;
    // Engine 2 announces held articles too; only a drafted one gets SEO.
    if (event.name === ENGINE2_ARTICLE_DRAFTED && d.status !== "drafted") return { outcome: "skipped", reason: "not_drafted" } as const;
    return runSeoPrepare(
      makeSeoDeps,
      { run: (name, fn) => step.run(name, fn) as never },
      {
        articleId: d.articleId,
        ...(typeof d.revision === "number" ? { expectedRevision: d.revision } : {}),
        mode: d.manual === true ? "manual" : "auto",
        runKey: createHash("sha1").update(event.id ?? "").digest("hex").slice(0, 16),
        ...(typeof d.salt === "string" ? { salt: d.salt } : {}),
      },
      loadSeoConfig(),
    );
  },
);
