import { inngest } from "../client";
import { runArticleWrite } from "@/engines/writer/run";
import { makeWriterDeps } from "@/lib/writer-deps";
import { articleDraftedEvent } from "../writer-events";

const ARTICLE_ID = /^art_[0-9a-f-]{36}$/;

/**
 * Engine 2. Runs when an article is requested (event "engine2/article.requested", data: { articleId }), which the
 * Articles page sends after it has saved the article. One article at a time (concurrency 1). A repeated or late event is
 * harmless: the first step skips any article that is not `requested` or `writing`.
 * Retries cover unknown technical errors only (a database blip). Known problems (a cap, a rate limit, bad output, a
 * changed topic) are recorded on the article as `failed` and wait for a human: "Try again" on the Articles page.
 * When an article finishes (drafted or held) the function announces it with "engine2/article.drafted" (ids only).
 */
export const articleWrite = inngest.createFunction(
  {
    id: "engine2-article-write",
    concurrency: { limit: 1 },
    retries: 2,
    triggers: [{ event: "engine2/article.requested" }],
  },
  async ({ event, step }) => {
    const articleId = (event.data as { articleId?: unknown } | undefined)?.articleId;
    if (typeof articleId !== "string" || !ARTICLE_ID.test(articleId)) return { outcome: "skipped", reason: "bad_event" } as const;
    const outcome = await runArticleWrite(makeWriterDeps, { run: (name, fn) => step.run(name, fn) as never }, { articleId });
    if (outcome.outcome === "drafted" || outcome.outcome === "held") {
      await step.sendEvent("announce-drafted", articleDraftedEvent({ articleId, revision: outcome.revision, status: outcome.outcome }));
    }
    return outcome;
  },
);
