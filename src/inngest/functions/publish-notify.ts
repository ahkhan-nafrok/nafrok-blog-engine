import { loadPubConfig } from "@/lib/config/engine-4";
import { notifyPostChanged } from "@/lib/publish-notify";
import { inngest } from "../client";
import { EVENT_POST_CHANGED } from "../publish-events";

/** After a publish or take-down: refresh nafrok.com and tell Bing. Separate from publishing, so a failure here never undoes or blocks a publish; Inngest retries it. */
export const publishNotify = inngest.createFunction(
  { id: "engine4-notify", concurrency: { limit: 2 }, retries: 4, triggers: [{ event: EVENT_POST_CHANGED }] },
  async ({ event, step }) => {
    const d = (event.data ?? {}) as { slug?: unknown; canonicalUrl?: unknown; kind?: unknown };
    if (typeof d.slug !== "string" || typeof d.canonicalUrl !== "string" || (d.kind !== "published" && d.kind !== "unpublished")) return { outcome: "skipped", reason: "bad_event" } as const;
    const cfg = loadPubConfig();
    const kind: "published" | "unpublished" = d.kind;
    const change = { slug: d.slug, canonicalUrl: d.canonicalUrl, kind };
    return step.run("notify", () => notifyPostChanged({ change, baseUrl: cfg.site.baseUrl, blogPath: cfg.presentation.blogPath }));
  },
);
