import type { ArticleListFilter, ArticleStore, NewArticle, PacketSource, QueuedTopic } from "@/engines/writer/ports";
import type { TopicPacket } from "@/schemas/topic-packet";
import type {
  ArticleDoc,
  ArticleFailure,
  ArticleRevisionDoc,
  DraftUnitDoc,
} from "@/schemas/writer/article";
import type { Outline } from "@/schemas/writer/outline";

/** In-memory twin of MongoArticleStore: same conditional rules, same return values. */
export class MemoryArticleStore implements ArticleStore {
  articles = new Map<string, ArticleDoc>();
  revisions: ArticleRevisionDoc[] = [];

  async createRequested(a: NewArticle) {
    const existing = [...this.articles.values()].find((x) => x.siteId === a.siteId && x.topicId === a.topicId);
    if (existing) return { article: structuredClone(existing), created: false };
    const doc: ArticleDoc = {
      _id: a.id, siteId: a.siteId, topicId: a.topicId, displayKeyword: a.displayKeyword, packetVersion: a.packetVersion,
      status: "requested", ...(a.insight ? { insight: a.insight } : {}), lengthMode: a.lengthMode,
      draftUnits: [], currentRevision: 0,
      statusHistory: [{ from: null, to: "requested", at: a.now, by: "admin", note: "write requested" }],
      createdAt: a.now, updatedAt: a.now,
    };
    this.articles.set(doc._id, doc);
    return { article: structuredClone(doc), created: true };
  }
  async get(id: string) {
    const a = this.articles.get(id);
    return a ? structuredClone(a) : null;
  }
  async getByTopic(topicId: string) {
    const a = [...this.articles.values()].find((x) => x.topicId === topicId);
    return a ? structuredClone(a) : null;
  }
  async list(f: ArticleListFilter = {}) {
    return [...this.articles.values()]
      .filter((a) => !f.statuses?.length || f.statuses.includes(a.status))
      .sort((x, y) => y.updatedAt.getTime() - x.updatedAt.getTime())
      .slice(0, f.limit ?? 100)
      .map((a) => structuredClone(a));
  }
  async begin(id: string, at: Date) {
    const a = this.articles.get(id);
    if (!a || a.status !== "requested") return "stale" as const;
    a.statusHistory.push({ from: "requested", to: "writing", at, by: "system" });
    a.status = "writing";
    a.updatedAt = at;
    delete a.failure;
    return "applied" as const;
  }
  async saveOutline(id: string, outline: Outline, units: number, at: Date) {
    const a = this.articles.get(id);
    if (!a || a.status !== "writing") return "stale" as const;
    a.outline = structuredClone(outline);
    a.progress = { step: "drafting", done: 0, total: units };
    a.updatedAt = at;
    return "applied" as const;
  }
  async saveUnit(id: string, unit: DraftUnitDoc, total: number, at: Date) {
    const a = this.articles.get(id);
    if (!a || a.status !== "writing") return "stale" as const;
    if (a.draftUnits.some((u) => u.unit === unit.unit)) return "exists" as const;
    a.draftUnits.push(structuredClone(unit));
    a.progress = { step: "drafting", done: unit.unit, total };
    a.updatedAt = at;
    return "applied" as const;
  }
  async finish(x: { articleId: string; revision: ArticleRevisionDoc; status: "drafted" | "held"; at: Date; note: string }) {
    if (!this.revisions.some((r) => r.articleId === x.revision.articleId && r.revision === x.revision.revision)) {
      this.revisions.push(structuredClone(x.revision));
    }
    const a = this.articles.get(x.articleId);
    if (!a || a.status !== "writing") return "stale" as const;
    a.statusHistory.push({ from: "writing", to: x.status, at: x.at, by: "system", note: x.note.slice(0, 400) });
    a.status = x.status;
    a.currentRevision = x.revision.revision;
    a.draftUnits = [];
    delete a.progress;
    delete a.failure;
    a.updatedAt = x.at;
    return "applied" as const;
  }
  async fail(id: string, failure: ArticleFailure) {
    const a = this.articles.get(id);
    if (!a || (a.status !== "requested" && a.status !== "writing")) return "stale" as const;
    a.statusHistory.push({ from: a.status, to: "failed", at: failure.at, by: "system", note: failure.reason.slice(0, 400) });
    a.status = "failed";
    a.failure = structuredClone(failure);
    a.updatedAt = failure.at;
    return "applied" as const;
  }
  async retry(id: string, at: Date) {
    const a = this.articles.get(id);
    if (!a || a.status !== "failed") return "stale" as const;
    a.statusHistory.push({ from: "failed", to: "requested", at, by: "admin", note: "try again" });
    a.status = "requested";
    delete a.failure;
    a.updatedAt = at;
    return "applied" as const;
  }
  async saveHumanRevision(x: { articleId: string; basedOn: number; revision: ArticleRevisionDoc; status: "drafted" | "held"; at: Date; note: string }) {
    const clash = this.revisions.find((r) => r.articleId === x.articleId && r.revision === x.revision.revision);
    let inserted = false;
    if (clash) {
      const same = clash.bodyMarkdown === x.revision.bodyMarkdown && clash.title === x.revision.title && clash.summary === x.revision.summary;
      if (!same) return "stale" as const;
    } else {
      this.revisions.push(structuredClone(x.revision));
      inserted = true;
    }
    const a = this.articles.get(x.articleId);
    if (!a || (a.status !== "drafted" && a.status !== "held") || a.currentRevision !== x.basedOn) {
      if (inserted) this.revisions = this.revisions.filter((r) => !(r.articleId === x.articleId && r.revision === x.revision.revision));
      return "stale" as const;
    }
    a.statusHistory.push({ from: a.status, to: x.status, at: x.at, by: "admin", note: x.note.slice(0, 400) });
    a.status = x.status;
    a.currentRevision = x.revision.revision;
    a.updatedAt = x.at;
    return "applied" as const;
  }
  async listRevisions(articleId: string, limit = 20) {
    return this.revisions
      .filter((r) => r.articleId === articleId)
      .sort((a, b) => b.revision - a.revision)
      .slice(0, limit)
      .map((r) => ({
        revision: r.revision,
        source: r.source,
        ...(r.basedOn !== undefined ? { basedOn: r.basedOn } : {}),
        wordCount: r.wordCount,
        checksPassed: r.checks.passed,
        failedChecks: [...new Set(r.checks.failures.map((f) => f.id))],
        createdAt: r.createdAt,
      }));
  }
  async getRevision(articleId: string, revision: number) {
    const r = this.revisions.find((x) => x.articleId === articleId && x.revision === revision);
    return r ? structuredClone(r) : null;
  }
  async latestRevision(articleId: string) {
    const rows = this.revisions.filter((x) => x.articleId === articleId).sort((a, b) => b.revision - a.revision);
    return rows[0] ? structuredClone(rows[0]) : null;
  }
}

/** In-memory twin of MongoPacketSource. Tests fill `topics` and `packets` directly. */
export class MemoryPacketSource implements PacketSource {
  topics = new Map<string, QueuedTopic & { statusHistory: Array<{ from: string | null; to: string; by: string; note?: string }> }>();
  packets: TopicPacket[] = [];

  addTopic(t: QueuedTopic) {
    this.topics.set(t.topicId, { ...t, statusHistory: [] });
  }
  async getTopic(topicId: string) {
    const t = this.topics.get(topicId);
    return t ? { topicId: t.topicId, packetVersion: t.packetVersion, siteId: t.siteId, displayKeyword: t.displayKeyword, status: t.status, updatedAt: t.updatedAt } : null;
  }
  async listQueued(limit: number) {
    return [...this.topics.values()]
      .filter((t) => t.status === "queued")
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
      .slice(0, limit)
      .map((t) => ({ topicId: t.topicId, packetVersion: t.packetVersion, siteId: t.siteId, displayKeyword: t.displayKeyword, status: t.status, updatedAt: t.updatedAt }));
  }
  async getPacket(topicId: string, packetVersion: number) {
    const p = this.packets.find((x) => x.topicId === topicId && x.packetVersion === packetVersion);
    return p ? structuredClone(p) : null;
  }
  async getLatestPacket(topicId: string) {
    const rows = this.packets.filter((p) => p.topicId === topicId).sort((a, b) => b.packetVersion - a.packetVersion);
    return rows[0] ? structuredClone(rows[0]) : null;
  }
  async markWritten(a: { topicId: string; articleId: string; at: Date; note: string }) {
    const t = this.topics.get(a.topicId);
    if (!t || t.status !== "queued") return "stale" as const;
    t.statusHistory.push({ from: "queued", to: "written", by: "system", note: `${a.note} (${a.articleId})` });
    t.status = "written";
    t.updatedAt = a.at;
    return "applied" as const;
  }
}

