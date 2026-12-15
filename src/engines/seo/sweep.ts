import type { SeoConfig } from "@/lib/config/engine-3";
import type { SeoSettingsStore, SeoSource, SeoStateStore } from "./ports";
import { MAX_CRASHES, retryDue, STALE_PREPARING_MS } from "./state";

const PAGE = 200;
/** A hard stop so one step can never run away: 20,000 drafted articles. */
const MAX_PAGES = 100;

/**
 * The safety net for lost events (design v3, section 5): finds drafted articles whose CURRENT revision has no SEO work
 * yet. It does not re-queue something that already ran for this revision and ended `ready`, `held` or `failed`, except
 * the failures `retryDue` allows (temporary errors, a new month's budget): a broken article cannot loop. A run that died
 * half way (preparing, untouched for 15 minutes) is picked up again, but only until it has died twice.
 * Reads ALL drafted articles, page by page, until it has `limit` of them to prepare.
 */
export async function findNeedingSeo(
  deps: { source: SeoSource; states: SeoStateStore; settings: SeoSettingsStore; config: SeoConfig; now: () => Date; drafterReady: boolean },
  limit: number,
): Promise<{ skipped?: string; articles: Array<{ articleId: string; currentRevision: number }> }> {
  const siteId = deps.config.site.siteId;
  if (!deps.config.limits.enabled) return { skipped: "disabled", articles: [] };
  if (!deps.drafterReady) return { skipped: "model_not_connected", articles: [] };
  if (await deps.settings.isPaused(siteId)) return { skipped: "paused", articles: [] };
  const now = deps.now();
  const needing: Array<{ articleId: string; currentRevision: number }> = [];
  let after: string | null = null;
  for (let page = 0; page < MAX_PAGES && needing.length < limit; page++) {
    const drafted: Array<{ articleId: string; currentRevision: number }> = await deps.source.listDraftedPage(after, PAGE);
    if (!drafted.length) break;
    const states = new Map((await deps.states.getMany(siteId, drafted.map((d) => d.articleId))).map((s) => [s.articleId, s]));
    needing.push(
      ...drafted.filter((d) => {
        // A record with no usable revision cannot be prepared or recorded; asking for it would block the queue.
        if (!Number.isInteger(d.currentRevision) || d.currentRevision < 1) return false;
        const s = states.get(d.articleId);
        if (!s) return true;
        if (s.status === "preparing") return now.getTime() - s.updatedAt.getTime() > STALE_PREPARING_MS && (s.crashes ?? 0) < MAX_CRASHES;
        if (s.articleRevision < d.currentRevision) return true;
        return s.articleRevision === d.currentRevision && retryDue(s, now);
      }),
    );
    if (drafted.length < PAGE) break;
    after = drafted[drafted.length - 1]!.articleId;
  }
  return { articles: needing.slice(0, limit) };
}
