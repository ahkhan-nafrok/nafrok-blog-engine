/**
 * Integration test for Engine 4's stores, against a TEST database only.
 *   npm run test:db
 * Safety: skipped unless MONGODB_DB contains "test". Uses a throwaway siteId and deletes everything it wrote.
 * This is the only place the real MongoDB conditions (status filters, unique indexes, $push/$slice) are exercised.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeClient, getDb } from "@/lib/db/client";
import { ensurePubDatabase, pubCollectionsFor, type PubCollections } from "@/lib/db/pub-collections";
import { MongoSlugFreezer } from "@/lib/db/pub-slug-freeze";
import { MongoPubImageStore, MongoPubPostStore, MongoPubSettingsStore, MongoPubSnapshotStore, MongoPubStateStore } from "@/lib/db/pub-store";
import { postKey, type PubPostDoc, type PubSnapshotDoc } from "@/schemas/publish/store";

const enabled = Boolean(process.env.MONGODB_URI && process.env.MONGODB_DB && /test/i.test(process.env.MONGODB_DB));
const siteId = `itest-${randomUUID().slice(0, 8)}`;
const art = (n: number) => `art_00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
let cols: PubCollections;
let states: MongoPubStateStore;
let posts: MongoPubPostStore;
let snaps: MongoPubSnapshotStore;
const T0 = new Date("2026-12-17T04:30:00Z");
const at = (min: number) => new Date(T0.getTime() + min * 60_000);
const d = enabled ? describe : describe.skip;

beforeAll(async () => {
  if (!enabled) return;
  const db = await getDb();
  await ensurePubDatabase(db, siteId, T0);
  cols = pubCollectionsFor(db);
  states = new MongoPubStateStore(db, 5);
  posts = new MongoPubPostStore(db);
  snaps = new MongoPubSnapshotStore(db);
});

afterAll(async () => {
  if (enabled) {
    const db = await getDb();
    await Promise.all([cols.states.deleteMany({ siteId }), cols.images.deleteMany({ siteId }), cols.snapshots.deleteMany({ siteId }), cols.posts.deleteMany({ siteId }), cols.settings.deleteMany({ siteId }), db.collection("seoSlugs").deleteMany({ siteId })]);
  }
  await closeClient();
});

const approval = (imageId: string, alt: string) => ({ at: T0, by: "admin", articleRevision: 1, packetId: "seo_x", imageId, altText: alt, contentHash: "a".repeat(64), bylineConfirmed: true as const, acknowledged: [] });
const live = (v: number) => ({ state: "live" as const, version: v, snapshotId: `pst_${v}`, articleRevision: 1, packetId: "seo_x", slug: "s", contentHash: "a".repeat(64), firstPublishedAt: T0, lastPublishedAt: T0 });

d("Engine 4 stores on MongoDB", () => {
  it("settings start paused until resumed", async () => {
    const s = new MongoPubSettingsStore(await getDb());
    expect(await s.isPaused(siteId)).toBe(true); // ensurePubDatabase creates the row paused
    await s.setPaused(siteId, false, "test", T0);
    expect(await s.isPaused(siteId)).toBe(false);
    expect(await new MongoPubSettingsStore(await getDb()).isPaused(`${siteId}-none`)).toBe(true); // no row means paused
  });

  it("walks the whole state machine with the real conditions", async () => {
    const a = art(1);
    await new MongoPubImageStore(await getDb()).insert({ _id: "img_00000000-0000-4000-8000-000000000001", siteId, articleId: a, publicId: "blog/x", version: 1, width: 1600, height: 900, bytes: 100, format: "jpg", createdAt: T0 });
    await states.ensure(siteId, a, T0);
    await states.ensure(siteId, a, T0); // idempotent
    expect(await cols.states.countDocuments({ siteId, articleId: a })).toBe(1);
    const img = "img_00000000-0000-4000-8000-000000000001";
    expect(await states.approve({ siteId, articleId: a, approval: approval(img, "alt"), now: T0 })).toBe(false); // no image/alt yet
    expect(await states.setImage({ siteId, articleId: a, imageId: img, alt: "alt", now: T0, by: "t" })).toBe(true);
    expect(await states.setAlt({ siteId, articleId: a, text: "alt", confirmed: true, now: T0, by: "t" })).toBe(true);
    expect(await states.approve({ siteId, articleId: a, approval: approval(img, "OTHER"), now: T0 })).toBe(false); // alt differs
    expect(await states.approve({ siteId, articleId: a, approval: approval(img, "alt"), now: T0 })).toBe(true);
    expect(await states.schedule({ siteId, articleId: a, publishAt: at(60), now: T0, by: "t" })).toBe(true);
    expect(await states.listDue(siteId, at(30), 5)).toHaveLength(0);
    expect((await states.listDue(siteId, at(61), 5)).map((x) => x.articleId)).toEqual([a]);
    expect(await states.cancelSchedule({ siteId, articleId: a, now: T0, by: "t" })).toBe(true);
    expect(await states.cancelSchedule({ siteId, articleId: a, now: T0, by: "t" })).toBe(false);

    const lease = { leaseMs: 600_000, maxCrashes: 1, mode: "now" as const };
    expect(await states.claim({ siteId, articleId: a, runId: "r1", now: at(1), ...lease })).toBe("claimed");
    expect(await states.claim({ siteId, articleId: a, runId: "r1", now: at(2), ...lease })).toBe("claimed"); // same run again
    expect(await states.claim({ siteId, articleId: a, runId: "r2", now: at(3), ...lease })).toBe("busy");
    expect(await states.setImage({ siteId, articleId: a, imageId: img, alt: "z", now: at(3), by: "t" })).toBe(false); // refused while publishing
    expect(await states.claim({ siteId, articleId: a, runId: "r2", now: at(20), ...lease })).toBe("claimed"); // takeover after the lease
    expect((await states.get(siteId, a))?.crashes).toBe(1);
    expect(await states.finishLive({ siteId, articleId: a, runId: "r1", live: live(1), now: at(21) })).toBe("stale"); // the old run is shut out
    expect(await states.claim({ siteId, articleId: a, runId: "r3", now: at(40), ...lease })).toBe("skip"); // crash limit reached: held
    expect((await states.get(siteId, a))?.status).toBe("held");

    expect(await states.approve({ siteId, articleId: a, approval: approval(img, "alt"), now: at(41) })).toBe(true); // held can be approved again
    expect(await states.claim({ siteId, articleId: a, runId: "r4", now: at(42), ...lease })).toBe("claimed");
    expect(await states.finishLive({ siteId, articleId: a, runId: "r4", live: live(1), now: at(43) })).toBe("applied");
    const done = (await states.get(siteId, a))!;
    expect(done).toMatchObject({ status: "draft", live: { state: "live", version: 1 } });
    expect(done.approval).toBeUndefined();
    expect(done.runId).toBeUndefined();
    expect(done.history.length).toBeLessThanOrEqual(5); // $slice keeps only the newest
    expect(await states.markUnpublished({ siteId, articleId: a, now: at(50), by: "t" })).toBe(true);
    expect(await states.markUnpublished({ siteId, articleId: a, now: at(51), by: "t" })).toBe(false);
    expect((await states.get(siteId, a))?.live?.state).toBe("unpublished");
  });

  it("finishHeld records the reason and frees the run", async () => {
    const a = art(2);
    const img = "img_00000000-0000-4000-8000-000000000002";
    await new MongoPubImageStore(await getDb()).insert({ _id: img, siteId, articleId: a, publicId: "blog/y", version: 1, width: 1600, height: 900, bytes: 100, format: "jpg", createdAt: T0 });
    await states.ensure(siteId, a, T0);
    await states.setImage({ siteId, articleId: a, imageId: img, alt: "alt", now: T0, by: "t" });
    await states.setAlt({ siteId, articleId: a, text: "alt", confirmed: true, now: T0, by: "t" });
    await states.approve({ siteId, articleId: a, approval: approval(img, "alt"), now: T0 });
    await states.claim({ siteId, articleId: a, runId: "h1", mode: "now", now: at(1), leaseMs: 600_000, maxCrashes: 2 });
    expect(await states.finishHeld({ siteId, articleId: a, runId: "h1", failure: { kind: "approval_stale", reason: "changed" }, now: at(2) })).toBe("applied");
    expect(await states.get(siteId, a)).toMatchObject({ status: "held", failure: { kind: "approval_stale" } });
  });

  it("the live index enforces one owner per slug and per article, and pages by cursor", async () => {
    const post = (n: number, slug: string, minutes: number): PubPostDoc => ({ _id: postKey(siteId, slug), siteId, articleId: art(n), slug, canonicalUrl: `https://nafrok.com/blog/${slug}`, state: "live", snapshotId: `pst_${n}`, version: 1, title: slug, description: "d", categoryId: "c", categoryName: "C", tags: [], cardImageUrl: "https://x.y/z", imageAlt: "a", readingMinutes: 1, publishedAt: at(minutes), modifiedAt: at(minutes) });
    expect(await posts.upsertLive(post(10, "one", 1))).toBe("ok");
    expect(await posts.upsertLive(post(10, "one", 1))).toBe("ok"); // same owner again (an update)
    expect(await posts.upsertLive(post(11, "one", 2))).toBe("slug_taken"); // another article, same slug
    expect(await posts.upsertLive(post(10, "other", 3))).toBe("slug_taken"); // same article, second slug
    expect(await posts.upsertLive(post(12, "two", 5))).toBe("ok");
    expect(await posts.upsertLive(post(13, "three", 5))).toBe("ok");
    const first = await posts.listLive(siteId, 2, null);
    expect(first.map((p) => p.slug)).toEqual(["two", "three"]); // same time: slug descending
    const rest = await posts.listLive(siteId, 5, { publishedAt: first[1]!.publishedAt, slug: first[1]!.slug });
    expect(rest.map((p) => p.slug)).toEqual(["one"]);
    expect(await posts.setGone(siteId, art(10), at(9))).toBe(true);
    expect(await posts.setGone(siteId, art(10), at(9))).toBe(false);
    expect((await posts.getBySlug(siteId, "one"))?.state).toBe("gone");
    expect((await posts.listAllLive(siteId, 10)).map((p) => p.slug)).toEqual(["two", "three"]);
  });

  it("snapshots are insert-only: the same id or version is a duplicate", async () => {
    const snap = (v: number, id = `pst_${art(20)}_${v}`): PubSnapshotDoc => ({ _id: id, siteId, articleId: art(20), version: v, contentHash: "b".repeat(64), content: {} as never, approvedBy: "t", approvedAt: T0, createdAt: T0 });
    expect(await snaps.insert(snap(1))).toBe("inserted");
    expect(await snaps.insert(snap(1))).toBe("duplicate");
    expect(await snaps.insert(snap(1, "pst_other"))).toBe("duplicate"); // unique (article, version)
    expect((await snaps.listForArticle(siteId, art(20), 5)).map((s) => s.version)).toEqual([1]);
  });

  it("the slug freezer changes only the article's own active row", async () => {
    const db = await getDb();
    const rows = db.collection<{ _id: string }>("seoSlugs");
    await rows.insertMany([
      { _id: `${siteId}:mine`, siteId, slug: "mine", articleId: art(30), active: true, state: "reserved", createdAt: T0 },
      { _id: `${siteId}:theirs`, siteId, slug: "theirs", articleId: art(31), active: true, state: "reserved", createdAt: T0 },
      { _id: `${siteId}:old`, siteId, slug: "old", articleId: art(30), active: false, state: "reserved", createdAt: T0 },
    ] as never);
    const f = new MongoSlugFreezer(db);
    expect(await f.freeze(siteId, art(30), "theirs")).toBe(false); // not this article's row
    expect(await f.freeze(siteId, art(30), "old")).toBe(false); // not the active row
    expect(await f.freeze(siteId, art(30), "mine")).toBe(true);
    const state = async (slug: string) => (await rows.findOne({ _id: `${siteId}:${slug}` }) as { state?: string } | null)?.state;
    expect([await state("mine"), await state("theirs"), await state("old")]).toEqual(["frozen", "reserved", "reserved"]);
  });
});
