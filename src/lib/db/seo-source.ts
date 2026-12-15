import type { Db, Document, Filter } from "mongodb";
import type { SeoSource } from "@/engines/seo/ports";

/**
 * Engine 3's ONLY door to Engine 1 and Engine 2 data. Reads only: find and findOne.
 * tests/unit/seo-source.test.ts fails if a write method appears in this file.
 * Collection names are written out here on purpose, so no upstream type or repository is imported.
 */
const UPSTREAM = { articles: "articles", revisions: "articleRevisions", packets: "topicPackets" } as const;

export class MongoSeoSource implements SeoSource {
  constructor(
    private readonly db: Pick<Db, "collection">,
    private readonly siteId: string,
  ) {}

  private col(name: string) {
    return this.db.collection<Document & { _id: string }>(name);
  }

  getArticle(articleId: string): Promise<unknown> {
    return this.col(UPSTREAM.articles).findOne(
      { _id: articleId, siteId: this.siteId },
      { projection: { draftUnits: 0, statusHistory: 0 } },
    );
  }

  getRevision(articleId: string, revision: number): Promise<unknown> {
    return this.col(UPSTREAM.revisions).findOne({ articleId, revision, siteId: this.siteId } as Filter<Document & { _id: string }>);
  }

  getPacket(topicId: string, packetVersion: number): Promise<unknown> {
    return this.col(UPSTREAM.packets).findOne(
      { topicId, packetVersion, siteId: this.siteId } as Filter<Document & { _id: string }>,
      { projection: { trail: 0 } },
    );
  }

  async listDraftedPage(after: string | null, limit: number): Promise<Array<{ articleId: string; currentRevision: number }>> {
    const rows = await this.col(UPSTREAM.articles)
      .find({ siteId: this.siteId, status: "drafted", ...(after ? { _id: { $gt: after } } : {}) } as Filter<Document & { _id: string }>, { projection: { _id: 1, currentRevision: 1 } })
      .sort({ _id: 1 })
      .limit(limit)
      .toArray();
    return rows.map((r) => ({ articleId: r._id, currentRevision: Number(r.currentRevision) }));
  }

  async listDrafted(limit: number): Promise<Array<{ articleId: string; currentRevision: number }>> {
    const rows = await this.col(UPSTREAM.articles)
      .find({ siteId: this.siteId, status: "drafted" } as Filter<Document & { _id: string }>, { projection: { _id: 1, currentRevision: 1 } })
      .sort({ updatedAt: -1 })
      .limit(limit)
      .toArray();
    return rows.map((r) => ({ articleId: r._id, currentRevision: Number(r.currentRevision) }));
  }
}
