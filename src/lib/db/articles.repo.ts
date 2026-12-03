import type { ArticleListFilter, ArticleStore, NewArticle, RevisionSummary } from "@/engines/writer/ports";
import type {
  ArticleDoc,
  ArticleFailure,
  ArticleRevisionDoc,
  DraftUnitDoc,
} from "@/schemas/writer/article";
import type { Outline } from "@/schemas/writer/outline";
import type { Collections } from "./collections";

function isDuplicateKeyError(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: unknown }).code === 11000;
}

type WriterCollections = Pick<Collections, "articles" | "articleRevisions">;

/**
 * The only code that writes `articles` and `articleRevisions`.
 * Every status change is CONDITIONAL on the status the caller expects (updateOne with the status in the filter), so a
 * repeated event or a late step never overwrites newer state. No transactions: the revision insert is idempotent
 * (unique articleId + revision) and always happens BEFORE the article points at it.
 */
export class MongoArticleStore implements ArticleStore {
  constructor(
    private readonly cols: WriterCollections,
    private readonly siteId: string,
  ) {}

  async createRequested(a: NewArticle): Promise<{ article: ArticleDoc; created: boolean }> {
    const doc: ArticleDoc = {
      _id: a.id,
      siteId: a.siteId,
      topicId: a.topicId,
      displayKeyword: a.displayKeyword,
      packetVersion: a.packetVersion,
      status: "requested",
      ...(a.insight ? { insight: a.insight } : {}),
      lengthMode: a.lengthMode,
      draftUnits: [],
      currentRevision: 0,
      statusHistory: [{ from: null, to: "requested", at: a.now, by: "admin", note: "write requested" }],
      createdAt: a.now,
      updatedAt: a.now,
    };
    try {
      await this.cols.articles.insertOne(doc);
      return { article: doc, created: true };
    } catch (err) {
      if (!isDuplicateKeyError(err)) throw err;
      const existing = await this.cols.articles.findOne({ siteId: a.siteId, topicId: a.topicId });
      if (!existing) throw err;
      return { article: existing, created: false };
    }
  }

  get(articleId: string): Promise<ArticleDoc | null> {
    return this.cols.articles.findOne({ _id: articleId, siteId: this.siteId });
  }

  getByTopic(topicId: string): Promise<ArticleDoc | null> {
    return this.cols.articles.findOne({ topicId, siteId: this.siteId });
  }

  async list(filter: ArticleListFilter = {}): Promise<ArticleDoc[]> {
    const q: Record<string, unknown> = { siteId: this.siteId };
    if (filter.statuses?.length) q.status = { $in: filter.statuses };
    return this.cols.articles
      .find(q)
      .sort({ updatedAt: -1 })
      .limit(filter.limit ?? 100)
      .toArray();
  }

  async begin(articleId: string, at: Date): Promise<"applied" | "stale"> {
    const res = await this.cols.articles.updateOne(
      { _id: articleId, siteId: this.siteId, status: "requested" },
      {
        $set: { status: "writing", updatedAt: at },
        $unset: { failure: "" },
        $push: { statusHistory: { from: "requested", to: "writing", at, by: "system" } },
      },
    );
    return res.matchedCount === 1 ? "applied" : "stale";
  }

  async saveOutline(articleId: string, outline: Outline, units: number, at: Date): Promise<"applied" | "stale"> {
    const res = await this.cols.articles.updateOne(
      { _id: articleId, siteId: this.siteId, status: "writing" },
      { $set: { outline, progress: { step: "drafting", done: 0, total: units }, updatedAt: at } },
    );
    return res.matchedCount === 1 ? "applied" : "stale";
  }

  async saveUnit(articleId: string, unit: DraftUnitDoc, total: number, at: Date): Promise<"applied" | "exists" | "stale"> {
    const res = await this.cols.articles.updateOne(
      { _id: articleId, siteId: this.siteId, status: "writing", "draftUnits.unit": { $ne: unit.unit } },
      {
        $push: { draftUnits: unit },
        $set: { updatedAt: at, progress: { step: "drafting", done: unit.unit, total } },
      },
    );
    if (res.matchedCount === 1) return "applied";
    // No match: either that unit is already stored, or the article is no longer `writing`.
    const now = await this.cols.articles.findOne(
      { _id: articleId, siteId: this.siteId },
      { projection: { status: 1, draftUnits: 1 } },
    );
    if (now?.status === "writing" && now.draftUnits?.some((u) => u.unit === unit.unit)) return "exists";
    return "stale";
  }

  async finish(a: {
    articleId: string;
    revision: ArticleRevisionDoc;
    status: "drafted" | "held";
    at: Date;
    note: string;
  }): Promise<"applied" | "stale"> {
    // 1. Revision first: a repeated call hits the unique index and is fine.
    try {
      await this.cols.articleRevisions.insertOne(a.revision);
    } catch (err) {
      if (!isDuplicateKeyError(err)) throw err;
    }
    // 2. Then point the article at it, only while it is still `writing`.
    const res = await this.cols.articles.updateOne(
      { _id: a.articleId, siteId: this.siteId, status: "writing" },
      {
        $set: { status: a.status, currentRevision: a.revision.revision, draftUnits: [], updatedAt: a.at },
        $unset: { progress: "", failure: "" },
        $push: { statusHistory: { from: "writing", to: a.status, at: a.at, by: "system", note: a.note.slice(0, 400) } },
      },
    );
    return res.matchedCount === 1 ? "applied" : "stale";
  }

  async fail(articleId: string, failure: ArticleFailure): Promise<"applied" | "stale"> {
    const res = await this.cols.articles.updateOne(
      { _id: articleId, siteId: this.siteId, status: { $in: ["requested", "writing"] } },
      [
        {
          $set: {
            statusHistory: {
              $concatArrays: [
                "$statusHistory",
                [{ from: "$status", to: "failed", at: failure.at, by: "system", note: failure.reason.slice(0, 400) }],
              ],
            },
          },
        },
        { $set: { status: "failed", failure, updatedAt: failure.at } },
      ],
    );
    return res.matchedCount === 1 ? "applied" : "stale";
  }

  async retry(articleId: string, at: Date): Promise<"applied" | "stale"> {
    const res = await this.cols.articles.updateOne(
      { _id: articleId, siteId: this.siteId, status: "failed" },
      {
        $set: { status: "requested", updatedAt: at },
        $unset: { failure: "" },
        $push: { statusHistory: { from: "failed", to: "requested", at, by: "admin", note: "try again" } },
      },
    );
    return res.matchedCount === 1 ? "applied" : "stale";
  }

  async saveHumanRevision(a: {
    articleId: string;
    basedOn: number;
    revision: ArticleRevisionDoc;
    status: "drafted" | "held";
    at: Date;
    note: string;
  }): Promise<"applied" | "stale"> {
    // 1. The revision row first. A row with this number that holds different text belongs to a competing save: refuse.
    let inserted = false;
    try {
      await this.cols.articleRevisions.insertOne(a.revision);
      inserted = true;
    } catch (err) {
      if (!isDuplicateKeyError(err)) throw err;
      const existing = await this.cols.articleRevisions.findOne({ articleId: a.articleId, revision: a.revision.revision, siteId: this.siteId });
      const same = existing && existing.bodyMarkdown === a.revision.bodyMarkdown && existing.title === a.revision.title && existing.summary === a.revision.summary;
      if (!same) return "stale";
    }
    // 2. Then point the article at it, only while it is finished and still on the revision this edit started from.
    const res = await this.cols.articles.updateOne(
      { _id: a.articleId, siteId: this.siteId, status: { $in: ["drafted", "held"] }, currentRevision: a.basedOn },
      [
        {
          $set: {
            statusHistory: {
              $concatArrays: ["$statusHistory", [{ from: "$status", to: a.status, at: a.at, by: "admin", note: { $literal: a.note.slice(0, 400) } }]],
            },
          },
        },
        { $set: { status: a.status, currentRevision: a.revision.revision, updatedAt: a.at } },
      ],
    );
    if (res.matchedCount === 1) return "applied";
    // Refused: take back the row this call wrote, so it cannot block the next save of that revision number.
    if (inserted) await this.cols.articleRevisions.deleteOne({ _id: a.revision._id, siteId: this.siteId }).catch(() => undefined);
    return "stale";
  }

  async listRevisions(articleId: string, limit = 20): Promise<RevisionSummary[]> {
    const rows = await this.cols.articleRevisions
      .find({ articleId, siteId: this.siteId }, { projection: { bodyMarkdown: 0 } })
      .sort({ revision: -1 })
      .limit(limit)
      .toArray();
    return rows.map((r) => ({
      revision: r.revision,
      source: r.source,
      ...(r.basedOn !== undefined ? { basedOn: r.basedOn } : {}),
      wordCount: r.wordCount,
      checksPassed: r.checks.passed,
      failedChecks: [...new Set(r.checks.failures.map((f) => f.id))],
      createdAt: r.createdAt,
    }));
  }

  getRevision(articleId: string, revision: number): Promise<ArticleRevisionDoc | null> {
    return this.cols.articleRevisions.findOne({ articleId, revision, siteId: this.siteId });
  }

  latestRevision(articleId: string): Promise<ArticleRevisionDoc | null> {
    return this.cols.articleRevisions.find({ articleId, siteId: this.siteId }).sort({ revision: -1 }).limit(1).next();
  }
}
