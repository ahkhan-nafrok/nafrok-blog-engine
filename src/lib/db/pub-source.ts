import type { Db, Document, Filter } from "mongodb";
import type { PublishSource } from "@/engines/publish/ports";

/**
 * Engine 4's ONLY door to Engine 2 and Engine 3 data. Reads only: find and findOne.
 * tests/unit/pub-source.test.ts fails if a write method appears in this file.
 * Collection names are written out here on purpose, so no upstream type or repository is imported.
 */
const UPSTREAM = { articles: "articles", revisions: "articleRevisions", seoStates: "seoStates", seoPackets: "seoPackets" } as const;

export class MongoPublishSource implements PublishSource {
  constructor(
    private readonly db: Pick<Db, "collection">,
    private readonly siteId: string,
  ) {}

  private col(name: string) {
    return this.db.collection<Document & { _id: string }>(name);
  }

  getArticle(articleId: string): Promise<unknown> {
    return this.col(UPSTREAM.articles).findOne({ _id: articleId, siteId: this.siteId }, { projection: { draftUnits: 0, statusHistory: 0 } });
  }

  getRevision(articleId: string, revision: number): Promise<unknown> {
    return this.col(UPSTREAM.revisions).findOne({ articleId, revision, siteId: this.siteId } as Filter<Document & { _id: string }>);
  }

  getSeoState(articleId: string): Promise<unknown> {
    return this.col(UPSTREAM.seoStates).findOne({ siteId: this.siteId, articleId } as Filter<Document & { _id: string }>);
  }

  getPacket(packetId: string): Promise<unknown> {
    return this.col(UPSTREAM.seoPackets).findOne({ _id: packetId, siteId: this.siteId });
  }

  async listDrafted(limit: number): Promise<Array<{ articleId: string; currentRevision: number; title?: string }>> {
    const rows = await this.col(UPSTREAM.articles)
      .find({ siteId: this.siteId, status: "drafted" } as Filter<Document & { _id: string }>, { projection: { _id: 1, currentRevision: 1, displayKeyword: 1 } })
      .sort({ updatedAt: -1 })
      .limit(limit)
      .toArray();
    return rows.map((r) => ({ articleId: r._id, currentRevision: Number(r.currentRevision), ...(typeof r.displayKeyword === "string" ? { title: r.displayKeyword } : {}) }));
  }
}
