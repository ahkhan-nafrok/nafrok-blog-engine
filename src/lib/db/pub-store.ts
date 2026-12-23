import type { Db, Filter, UpdateFilter } from "mongodb";
import { claimDecision, nextCrashes } from "@/engines/publish/state";
import type { PubImageStore, PubPostStore, PubSettingsStore, PubSnapshotStore, PubStateStore } from "@/engines/publish/ports";
import { postKey, pubSettingsId, pubStateId, type PubImageDoc, type PubPostDoc, type PubSnapshotDoc, type PubStateDoc } from "@/schemas/publish/store";
import { PUB_COLLECTION_NAMES } from "./pub-collections";

const dup = (e: unknown) => (e as { code?: number }).code === 11000;

/** Engine 4's workflow pointer on MongoDB. Every write is conditional on what was just read. */
export class MongoPubStateStore implements PubStateStore {
  constructor(
    private readonly db: Pick<Db, "collection">,
    private readonly keep = 40,
  ) {}
  private col() {
    return this.db.collection<PubStateDoc>(PUB_COLLECTION_NAMES.states);
  }
  private hist(event: string, at: Date, by: string, note?: string) {
    return { $each: [{ event, at, by, ...(note ? { note: note.slice(0, 400) } : {}) }], $slice: -this.keep };
  }
  private async apply(filter: Filter<PubStateDoc>, update: UpdateFilter<PubStateDoc>): Promise<boolean> {
    const r = await this.col().updateOne(filter, update);
    return r.matchedCount > 0;
  }

  get(siteId: string, articleId: string) {
    return this.col().findOne({ _id: pubStateId(siteId, articleId), siteId });
  }
  getMany(siteId: string, articleIds: string[]) {
    return this.col().find({ siteId, articleId: { $in: articleIds } }).toArray();
  }
  async ensure(siteId: string, articleId: string, now: Date) {
    const _id = pubStateId(siteId, articleId);
    await this.col().updateOne({ _id }, { $setOnInsert: { _id, siteId, articleId, status: "draft", history: [], createdAt: now, updatedAt: now } }, { upsert: true });
    return (await this.col().findOne({ _id }))!;
  }
  setImage(a: Parameters<PubStateStore["setImage"]>[0]) {
    return this.apply(
      { _id: pubStateId(a.siteId, a.articleId), status: { $ne: "publishing" } },
      { $set: { imageId: a.imageId, alt: { text: a.alt, confirmed: false }, status: "draft", updatedAt: a.now }, $unset: { approval: "", publishAt: "", failure: "" }, $push: { history: this.hist("image_uploaded", a.now, a.by) } },
    );
  }
  async setAlt(a: Parameters<PubStateStore["setAlt"]>[0]) {
    const _id = pubStateId(a.siteId, a.articleId);
    const doc = await this.col().findOne({ _id });
    if (!doc || doc.status === "publishing" || !doc.imageId) return false;
    const changed = doc.alt?.text !== a.text || doc.alt?.confirmed !== a.confirmed;
    if (!changed) return true;
    // Any change to the alt text or its confirmation cancels an approval: what the public sees would differ.
    return this.apply(
      { _id, status: { $ne: "publishing" }, updatedAt: doc.updatedAt },
      { $set: { alt: { text: a.text, confirmed: a.confirmed }, status: "draft", updatedAt: a.now }, $unset: { approval: "", publishAt: "", failure: "" }, $push: { history: this.hist(a.confirmed ? "alt_confirmed" : "alt_edited", a.now, a.by) } },
    );
  }
  approve(a: Parameters<PubStateStore["approve"]>[0]) {
    return this.apply(
      { _id: pubStateId(a.siteId, a.articleId), status: { $in: ["draft", "held", "approved"] }, imageId: a.approval.imageId, "alt.text": a.approval.altText, "alt.confirmed": true },
      { $set: { status: "approved", approval: a.approval, updatedAt: a.now }, $unset: { publishAt: "", failure: "" }, $push: { history: this.hist("approved", a.now, a.approval.by, a.approval.acknowledged.length ? `acknowledged: ${a.approval.acknowledged.map((x) => x.id).join(", ")}` : undefined) } },
    );
  }
  withdraw(a: Parameters<PubStateStore["withdraw"]>[0]) {
    return this.apply({ _id: pubStateId(a.siteId, a.articleId), status: { $in: ["approved", "scheduled", "held"] } }, { $set: { status: "draft", updatedAt: a.now }, $unset: { approval: "", publishAt: "" }, $push: { history: this.hist("withdrawn", a.now, a.by, a.note) } });
  }
  schedule(a: Parameters<PubStateStore["schedule"]>[0]) {
    return this.apply({ _id: pubStateId(a.siteId, a.articleId), status: { $in: ["approved", "scheduled"] }, approval: { $exists: true } }, { $set: { status: "scheduled", publishAt: a.publishAt, updatedAt: a.now }, $push: { history: this.hist("scheduled", a.now, a.by, a.publishAt.toISOString()) } });
  }
  cancelSchedule(a: Parameters<PubStateStore["cancelSchedule"]>[0]) {
    return this.apply({ _id: pubStateId(a.siteId, a.articleId), status: "scheduled" }, { $set: { status: "approved", updatedAt: a.now }, $unset: { publishAt: "" }, $push: { history: this.hist("schedule_cancelled", a.now, a.by) } });
  }
  async claim(a: Parameters<PubStateStore["claim"]>[0]) {
    const _id = pubStateId(a.siteId, a.articleId);
    const doc = await this.col().findOne({ _id });
    const decision = claimDecision(doc, a);
    if (decision === "skip") return "skip";
    if (decision === "busy") return "busy";
    if (!doc) return "skip";
    if (decision === "dead") {
      const reason = "The publish run died repeatedly. Check the post, then approve and publish again.";
      await this.apply({ _id, status: "publishing", runId: doc.runId }, { $set: { status: "held", failure: { kind: "crashed", reason, at: a.now }, updatedAt: a.now }, $unset: { runId: "", publishAt: "" }, $push: { history: this.hist("held", a.now, "system", reason) } });
      return "skip";
    }
    const ok = await this.apply(
      { _id, status: doc.status, updatedAt: doc.updatedAt },
      { $set: { status: "publishing", runId: a.runId, crashes: nextCrashes(doc, decision, a.runId), updatedAt: a.now }, $unset: { failure: "" }, $push: { history: this.hist(decision === "takeover" ? "takeover" : "publishing", a.now, "system", a.mode) } },
    );
    return ok ? "claimed" : "busy";
  }
  touch(siteId: string, articleId: string, runId: string, now: Date) {
    return this.apply({ _id: pubStateId(siteId, articleId), status: "publishing", runId }, { $set: { updatedAt: now } });
  }
  async finishLive(a: Parameters<PubStateStore["finishLive"]>[0]) {
    const ok = await this.apply(
      { _id: pubStateId(a.siteId, a.articleId), status: "publishing", runId: a.runId },
      { $set: { status: "draft", live: a.live, updatedAt: a.now }, $unset: { runId: "", approval: "", publishAt: "", failure: "", crashes: "" }, $push: { history: this.hist("published", a.now, "system", `version ${a.live.version}`) } },
    );
    return ok ? ("applied" as const) : ("stale" as const);
  }
  async finishHeld(a: Parameters<PubStateStore["finishHeld"]>[0]) {
    const ok = await this.apply(
      { _id: pubStateId(a.siteId, a.articleId), status: "publishing", runId: a.runId },
      { $set: { status: "held", failure: { kind: a.failure.kind, reason: a.failure.reason.slice(0, 400), at: a.now }, updatedAt: a.now }, $unset: { runId: "", publishAt: "" }, $push: { history: this.hist("held", a.now, "system", a.failure.reason) } },
    );
    return ok ? ("applied" as const) : ("stale" as const);
  }
  markUnpublished(a: Parameters<PubStateStore["markUnpublished"]>[0]) {
    return this.apply(
      { _id: pubStateId(a.siteId, a.articleId), status: { $ne: "publishing" }, "live.state": "live" },
      { $set: { "live.state": "unpublished", "live.unpublishedAt": a.now, status: "draft", updatedAt: a.now }, $unset: { approval: "", publishAt: "", failure: "" }, $push: { history: this.hist("unpublished", a.now, a.by) } },
    );
  }
  listDue(siteId: string, now: Date, limit: number) {
    return this.col().find({ siteId, status: "scheduled", publishAt: { $lte: now } }).sort({ publishAt: 1 }).limit(limit).toArray();
  }
  listStalePublishing(siteId: string, before: Date, limit: number) {
    return this.col().find({ siteId, status: "publishing", updatedAt: { $lt: before } }).sort({ updatedAt: 1 }).limit(limit).toArray();
  }
  listByStatus(siteId: string, status: PubStateDoc["status"], limit: number) {
    return this.col().find({ siteId, status }).sort({ updatedAt: -1 }).limit(limit).toArray();
  }
}

export class MongoPubImageStore implements PubImageStore {
  constructor(private readonly db: Pick<Db, "collection">) {}
  private col() {
    return this.db.collection<PubImageDoc>(PUB_COLLECTION_NAMES.images);
  }
  async insert(doc: PubImageDoc) {
    await this.col().insertOne(doc);
  }
  get(siteId: string, imageId: string) {
    return this.col().findOne({ _id: imageId, siteId });
  }
}

export class MongoPubSnapshotStore implements PubSnapshotStore {
  constructor(private readonly db: Pick<Db, "collection">) {}
  private col() {
    return this.db.collection<PubSnapshotDoc>(PUB_COLLECTION_NAMES.snapshots);
  }
  async insert(doc: PubSnapshotDoc) {
    try {
      await this.col().insertOne(doc);
      return "inserted" as const;
    } catch (e) {
      if (dup(e)) return "duplicate" as const;
      throw e;
    }
  }
  get(siteId: string, id: string) {
    return this.col().findOne({ _id: id, siteId });
  }
  listForArticle(siteId: string, articleId: string, limit: number) {
    return this.col().find({ siteId, articleId }, { projection: { content: 0 } }).sort({ version: -1 }).limit(limit).toArray() as Promise<PubSnapshotDoc[]>;
  }
}

export class MongoPubPostStore implements PubPostStore {
  constructor(private readonly db: Pick<Db, "collection">) {}
  private col() {
    return this.db.collection<PubPostDoc>(PUB_COLLECTION_NAMES.posts);
  }
  getBySlug(siteId: string, slug: string) {
    return this.col().findOne({ _id: postKey(siteId, slug), siteId });
  }
  getByArticle(siteId: string, articleId: string) {
    return this.col().findOne({ siteId, articleId });
  }
  async upsertLive(doc: PubPostDoc) {
    try {
      // The filter names the article too: a row owned by another article is not matched, so the insert hits the unique _id.
      await this.col().replaceOne({ _id: doc._id, articleId: doc.articleId }, doc, { upsert: true });
      return "ok" as const;
    } catch (e) {
      if (dup(e)) return "slug_taken" as const;
      throw e;
    }
  }
  async setGone(siteId: string, articleId: string, now: Date) {
    const r = await this.col().updateOne({ siteId, articleId, state: "live" }, { $set: { state: "gone", goneAt: now } });
    return r.modifiedCount > 0;
  }
  listLive(siteId: string, limit: number, cursor: { publishedAt: Date; slug: string } | null) {
    const filter: Filter<PubPostDoc> = cursor
      ? { siteId, state: "live", $or: [{ publishedAt: { $lt: cursor.publishedAt } }, { publishedAt: cursor.publishedAt, slug: { $lt: cursor.slug } }] }
      : { siteId, state: "live" };
    return this.col().find(filter).sort({ publishedAt: -1, slug: -1 }).limit(limit).toArray();
  }
  listAllLive(siteId: string, cap: number) {
    return this.col().find({ siteId, state: "live" }).sort({ publishedAt: -1, slug: -1 }).limit(cap).toArray();
  }
}

export class MongoPubSettingsStore implements PubSettingsStore {
  constructor(private readonly db: Pick<Db, "collection">) {}
  private col() {
    return this.db.collection<{ _id: string; siteId: string; paused: boolean; updatedAt: Date; updatedBy: string }>(PUB_COLLECTION_NAMES.settings);
  }
  /** No settings row means paused: Engine 4 publishes nothing until pub:db-init and pub:resume have been run. */
  async isPaused(siteId: string) {
    const doc = await this.col().findOne({ _id: pubSettingsId(siteId) });
    return doc?.paused ?? true;
  }
  async setPaused(siteId: string, paused: boolean, by: string, now: Date) {
    await this.col().updateOne({ _id: pubSettingsId(siteId) }, { $set: { paused, updatedAt: now, updatedBy: by }, $setOnInsert: { siteId } }, { upsert: true });
  }
}
