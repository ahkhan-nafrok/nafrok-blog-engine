import type { SeoSlugStore } from "./ports";

export type ReserveResult = { ok: true; slug: string; changed: boolean } | { ok: false; reason: "taken" | "frozen" | "conflict" };

export const slugKey = (siteId: string, slug: string) => `${siteId}:${slug}`;

/**
 * Claim a slug for an article. Safe to run again after a crash at any step.
 * Order: refuse early (frozen / taken), insert the new row inactive, switch the active mark, drop the old reservation.
 * Slugs are never suffixed automatically; a clash is returned so a person or the model picks another.
 * A frozen slug (set by Engine 4 at publish) is never moved.
 */
export async function reserveSlug(store: SeoSlugStore, a: { siteId: string; articleId: string; slug: string; now: Date }): Promise<ReserveResult> {
  const current = await store.getActive(a.siteId, a.articleId);
  if (current && current.slug !== a.slug && current.state === "frozen") return { ok: false, reason: "frozen" };

  const existing = await store.get(a.siteId, a.slug);
  if (existing && existing.articleId !== a.articleId) return { ok: false, reason: "taken" };
  if (existing?.active) {
    await dropLeftovers(store, a);
    return { ok: true, slug: a.slug, changed: false };
  }

  if (!existing) {
    const r = await store.insert({ _id: slugKey(a.siteId, a.slug), siteId: a.siteId, slug: a.slug, articleId: a.articleId, active: false, state: "reserved", createdAt: a.now });
    if (r === "duplicate") {
      const again = await store.get(a.siteId, a.slug);
      if (!again || again.articleId !== a.articleId) return { ok: false, reason: "taken" };
    }
  }
  if (current && current.slug !== a.slug) await store.setActive(a.siteId, current.slug, false);
  // "conflict": a second run for the same article changed things at the same moment. Nothing is lost; run again.
  if (!(await store.setActive(a.siteId, a.slug, true))) return { ok: false, reason: "conflict" };
  await dropLeftovers(store, a);
  return { ok: true, slug: a.slug, changed: true };
}

/** Drop every other reservation this article left behind, including one orphaned by a crash. Frozen rows stay for redirects. */
async function dropLeftovers(store: SeoSlugStore, a: { siteId: string; articleId: string; slug: string }): Promise<void> {
  for (const row of await store.listForArticle(a.siteId, a.articleId)) {
    if (row.slug !== a.slug && row.state === "reserved" && !row.active) await store.remove(a.siteId, row.slug);
  }
}
