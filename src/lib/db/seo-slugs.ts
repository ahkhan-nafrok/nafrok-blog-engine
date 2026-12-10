import type { Db } from "mongodb";
import type { SeoSlugStore } from "@/engines/seo/ports";
import type { SeoSlugDoc } from "@/schemas/seo/store";
import { SEO_COLLECTION_NAMES } from "./seo-collections";

/** The slug ledger on MongoDB. `_id` is "<siteId>:<slug>", so a duplicate slug is refused by the database (code 11000). */
export class MongoSeoSlugStore implements SeoSlugStore {
  constructor(private readonly db: Pick<Db, "collection">) {}
  private col() {
    return this.db.collection<SeoSlugDoc>(SEO_COLLECTION_NAMES.slugs);
  }
  get(siteId: string, slug: string) {
    return this.col().findOne({ _id: `${siteId}:${slug}`, siteId });
  }
  getActive(siteId: string, articleId: string) {
    return this.col().findOne({ siteId, articleId, active: true });
  }
  listForArticle(siteId: string, articleId: string) {
    return this.col().find({ siteId, articleId }).toArray();
  }
  async insert(doc: SeoSlugDoc) {
    try {
      await this.col().insertOne(doc);
      return "inserted" as const;
    } catch (e) {
      if ((e as { code?: number }).code === 11000) return "duplicate" as const;
      throw e;
    }
  }
  async setActive(siteId: string, slug: string, active: boolean) {
    try {
      const r = await this.col().updateOne({ _id: `${siteId}:${slug}`, siteId }, { $set: { active } });
      return r.matchedCount > 0;
    } catch (e) {
      if ((e as { code?: number }).code === 11000) return false;
      throw e;
    }
  }
  async remove(siteId: string, slug: string) {
    await this.col().deleteOne({ _id: `${siteId}:${slug}`, siteId, state: "reserved", active: false });
  }
}
