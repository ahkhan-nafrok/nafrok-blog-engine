import type { Db } from "mongodb";
import { claimDecision, nextCrashes, nextRetries, seoStateId } from "@/engines/seo/state";
import type { ClaimResult, SeoOverrideStore, SeoPacketStore, SeoSettingsStore, SeoStateStore } from "@/engines/seo/ports";
import type { SeoOverrideDoc, SeoPacketDoc, SeoSettingsDoc, SeoStateDoc } from "@/schemas/seo/store";
import { SEO_COLLECTION_NAMES, seoSettingsId } from "./seo-collections";

const dup = (e: unknown) => (e as { code?: number }).code === 11000;
const HISTORY_KEEP = 30;

/** Engine 3's state pointer on MongoDB. Every write is conditional on what was just read. */
export class MongoSeoStateStore implements SeoStateStore {
  constructor(private readonly db: Pick<Db, "collection">) {}
  private col() {
    return this.db.collection<SeoStateDoc>(SEO_COLLECTION_NAMES.states);
  }
  get(siteId: string, articleId: string) {
    return this.col().findOne({ _id: seoStateId(siteId, articleId), siteId });
  }
  getMany(siteId: string, articleIds: string[]) {
    return this.col().find({ siteId, articleId: { $in: articleIds } }).toArray();
  }
  async claim(a: Parameters<SeoStateStore["claim"]>[0]): Promise<ClaimResult> {
    const _id = seoStateId(a.siteId, a.articleId);
    const doc = await this.get(a.siteId, a.articleId);
    const decision = claimDecision(doc, a);
    if (decision === "dead") {
      const reason = "The run for this article died repeatedly; it is not retried by itself. Press Try again when ready.";
      await this.col().updateOne({ _id, status: "preparing", runId: doc?.runId }, { $set: { status: "failed", updatedAt: a.now, failure: { kind: "crashed", reason, at: a.now } }, $unset: { runId: "" }, $push: { history: { $each: [{ status: "failed", at: a.now, by: "system", note: reason }], $slice: -HISTORY_KEEP } } });
      return "skip";
    }
    if (decision !== "claim") return decision;
    const crashes = nextCrashes(doc, a.runId);
    const retries = nextRetries(doc, a);
    const entry = { status: "preparing" as const, at: a.now, by: "system" as const, note: `revision ${a.articleRevision}` };
    if (!doc) {
      try {
        await this.col().insertOne({ _id, siteId: a.siteId, articleId: a.articleId, articleRevision: a.articleRevision, status: "preparing", runId: a.runId, crashes: 0, retries: 0, salted: a.salted ?? false, history: [entry], createdAt: a.now, updatedAt: a.now });
        return "claimed";
      } catch (e) {
        if (dup(e)) return "busy";
        throw e;
      }
    }
    const r = await this.col().updateOne(
      { _id, status: doc.status, updatedAt: doc.updatedAt },
      { $set: { status: "preparing", articleRevision: a.articleRevision, runId: a.runId, crashes, retries, salted: a.salted ?? false, updatedAt: a.now }, $unset: { failure: "" }, $push: { history: { $each: [entry], $slice: -HISTORY_KEEP } } },
    );
    return r.matchedCount > 0 ? "claimed" : "busy";
  }
  async touch(siteId: string, articleId: string, runId: string, now: Date) {
    const r = await this.col().updateOne({ _id: seoStateId(siteId, articleId), status: "preparing", runId }, { $set: { updatedAt: now } });
    return r.matchedCount > 0;
  }
  async finish(a: Parameters<SeoStateStore["finish"]>[0]) {
    const entry = { status: a.status, at: a.now, by: "system" as const, ...(a.note ?? a.failure?.reason ? { note: (a.note ?? a.failure?.reason ?? "").slice(0, 400) } : {}) };
    const set: Record<string, unknown> = { status: a.status, articleRevision: a.articleRevision, updatedAt: a.now };
    const unset: Record<string, ""> = { runId: "" };
    if (a.packetId) set.currentPacketId = a.packetId;
    if (a.failure) set.failure = { kind: a.failure.kind, reason: a.failure.reason.slice(0, 400), at: a.now };
    else unset.failure = "";
    const r = await this.col().updateOne({ _id: seoStateId(a.siteId, a.articleId), status: "preparing", runId: a.runId }, { $set: set, $unset: unset, $push: { history: { $each: [entry], $slice: -HISTORY_KEEP } } });
    return r.matchedCount > 0 ? ("applied" as const) : ("stale" as const);
  }
}

export class MongoSeoPacketStore implements SeoPacketStore {
  constructor(private readonly db: Pick<Db, "collection">) {}
  private col() {
    return this.db.collection<SeoPacketDoc>(SEO_COLLECTION_NAMES.packets);
  }
  findByHash(siteId: string, articleId: string, articleRevision: number, inputHash: string) {
    return this.col().findOne({ siteId, articleId, articleRevision, inputHash }, { sort: { seoRevision: -1 } });
  }
  async nextSeoRevision(siteId: string, articleId: string, articleRevision: number) {
    const top = await this.col().findOne({ siteId, articleId, articleRevision }, { sort: { seoRevision: -1 }, projection: { seoRevision: 1 } });
    return (top?.seoRevision ?? 0) + 1;
  }
  findLatest(siteId: string, articleId: string, articleRevision: number) {
    return this.col().findOne({ siteId, articleId, articleRevision }, { sort: { seoRevision: -1 } });
  }
  findLatestModel(siteId: string, articleId: string, articleRevision: number) {
    return this.col().findOne({ siteId, articleId, articleRevision, source: "engine3" }, { sort: { seoRevision: -1 } });
  }
  get(siteId: string, packetId: string) {
    return this.col().findOne({ _id: packetId, siteId });
  }
  listForArticle(siteId: string, articleId: string, limit: number) {
    return this.col().find({ siteId, articleId }).sort({ createdAt: -1 }).limit(limit).toArray();
  }
  async insert(doc: SeoPacketDoc) {
    try {
      await this.col().insertOne(doc);
      return "inserted" as const;
    } catch (e) {
      if (dup(e)) return "duplicate" as const;
      throw e;
    }
  }
}

export class MongoSeoOverrideStore implements SeoOverrideStore {
  constructor(private readonly db: Pick<Db, "collection">) {}
  list(siteId: string, articleId: string) {
    return this.db.collection<SeoOverrideDoc>(SEO_COLLECTION_NAMES.overrides).find({ siteId, articleId }).toArray();
  }
  async set(doc: SeoOverrideDoc) {
    await this.db.collection<SeoOverrideDoc>(SEO_COLLECTION_NAMES.overrides).replaceOne({ _id: doc._id, siteId: doc.siteId }, doc, { upsert: true });
  }
  async remove(siteId: string, articleId: string, field: SeoOverrideDoc["field"]) {
    await this.db.collection<SeoOverrideDoc>(SEO_COLLECTION_NAMES.overrides).deleteOne({ siteId, articleId, field });
  }
}

/** A missing settings row counts as PAUSED: Engine 3 starts only after `seo:db-init` and an explicit resume. */
export class MongoSeoSettingsStore implements SeoSettingsStore {
  constructor(private readonly db: Pick<Db, "collection">) {}
  async isPaused(siteId: string) {
    const doc = await this.db.collection<SeoSettingsDoc>(SEO_COLLECTION_NAMES.settings).findOne({ _id: seoSettingsId(siteId) });
    return doc?.paused ?? true;
  }
  async setPaused(siteId: string, paused: boolean, by: string, now: Date) {
    const _id = seoSettingsId(siteId);
    await this.db.collection<SeoSettingsDoc>(SEO_COLLECTION_NAMES.settings).updateOne({ _id }, { $set: { paused, updatedAt: now, updatedBy: by }, $setOnInsert: { siteId } }, { upsert: true });
  }
}
