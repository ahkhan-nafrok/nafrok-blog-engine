import type { SeoConfig } from "@/lib/config/engine-3";
import type { SeoSettingsStore, SeoSource, SeoStateStore } from "./ports";
import { MAX_CRASHES, STALE_PREPARING_MS } from "./state";

/**
 * The safety net for lost events (design v3, section 5): finds drafted articles whose CURRENT revision has no SEO work
 * yet. It never re-queues something that already ran for this revision and ended `ready`, `held` or `failed`: those wait
 * for you ("Try again"), so a broken article cannot loop. A run that died half way (preparing, untouched for 15 minutes)
 * is picked up again, but only until it has died twice. Looks at the newest 200 drafted articles.
 */
export async function findNeedingSeo(
  deps: { source: SeoSource; states: SeoStateStore; settings: SeoSettingsStore; config: SeoConfig; now: () => Date; drafterReady: boolean },
  limit: number,
): Promise<{ skipped?: string; articles: Array<{ articleId: string; currentRevision: number }> }> {
  const siteId = deps.config.site.siteId;
  if (!deps.config.limits.enabled) return { skipped: "disabled", articles: [] };
  if (!deps.drafterReady) return { skipped: "model_not_connected", articles: [] };
  if (await deps.settings.isPaused(siteId)) return { skipped: "paused", articles: [] };
  const drafted = await deps.source.listDrafted(200);
  const states = new Map((await deps.states.getMany(siteId, drafted.map((d) => d.articleId))).map((s) => [s.articleId, s]));
  const now = deps.now().getTime();
  const needing = drafted.filter((d) => {
    const s = states.get(d.articleId);
    if (!s) return true;
    if (s.status === "preparing") return now - s.updatedAt.getTime() > STALE_PREPARING_MS && (s.crashes ?? 0) < MAX_CRASHES;
    return s.articleRevision < d.currentRevision;
  });
  return { articles: needing.slice(0, limit) };
}
