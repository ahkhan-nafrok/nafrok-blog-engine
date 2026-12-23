import type { Db } from "mongodb";
import type { SlugFreezer } from "@/engines/publish/ports";

/**
 * THE ONE narrow write Engine 4 makes outside its own collections (blueprint section 3.2): when a post goes live, its
 * row in Engine 3's slug ledger becomes "frozen", which Engine 3 already obeys (it never moves a frozen slug).
 * Conditional on this article owning the row and the row being its active one; changes only `state`.
 * tests/unit/pub-boundary.test.ts fails if any other Engine 4 file mentions seoSlugs.
 * A failure never blocks publishing: Engine 4's own post index (unique slug) is the authority.
 */
export class MongoSlugFreezer implements SlugFreezer {
  constructor(private readonly db: Pick<Db, "collection">) {}
  async freeze(siteId: string, articleId: string, slug: string): Promise<boolean> {
    try {
      const r = await this.db.collection<{ _id: string }>("seoSlugs").updateOne({ _id: `${siteId}:${slug}`, siteId, articleId, active: true } as never, { $set: { state: "frozen" } } as never);
      return r.matchedCount > 0;
    } catch {
      return false;
    }
  }
}
