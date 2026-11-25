import { beforeEach, describe, expect, it } from "vitest";
import { MemoryArticleStore, MemoryPacketSource } from "../helpers/memory-article-store";
import { loadPacketFixture } from "../helpers/packet-fixture";
import { ART_ID, T0, TOPIC_ID, goodOutline, newArticle, revision, unit } from "../helpers/writer-builders";

const LATER = new Date("2026-11-25T10:05:00Z");

describe("ArticleStore rules (in-memory twin; the Mongo class obeys the same rules, see tests/integration/writer-stores.test.ts)", () => {
  let store: MemoryArticleStore;
  beforeEach(() => { store = new MemoryArticleStore(); });

  it("creates one article per topic: a second request returns the first", async () => {
    const a = await store.createRequested(newArticle());
    expect(a.created).toBe(true);
    expect(a.article.status).toBe("requested");
    const b = await store.createRequested(newArticle({ id: "art_22222222-2222-2222-2222-222222222222", insight: "other" }));
    expect(b.created).toBe(false);
    expect(b.article._id).toBe(ART_ID);
    expect(b.article.insight).toBeUndefined();
    expect(store.articles.size).toBe(1);
  });

  it("moves requested -> writing once; a repeat is stale", async () => {
    await store.createRequested(newArticle());
    expect(await store.begin(ART_ID, T0)).toBe("applied");
    expect(await store.begin(ART_ID, T0)).toBe("stale");
    expect((await store.get(ART_ID))!.statusHistory.map((s) => s.to)).toEqual(["requested", "writing"]);
  });

  it("stores the outline and units only while writing, and a unit only once", async () => {
    await store.createRequested(newArticle());
    expect(await store.saveOutline(ART_ID, goodOutline(), 3, T0)).toBe("stale");
    expect(await store.saveUnit(ART_ID, unit(1), 3, T0)).toBe("stale");
    await store.begin(ART_ID, T0);
    expect(await store.saveOutline(ART_ID, goodOutline(), 3, T0)).toBe("applied");
    expect(await store.saveUnit(ART_ID, unit(1), 3, T0)).toBe("applied");
    expect(await store.saveUnit(ART_ID, unit(1, { markdown: "changed" }), 3, T0)).toBe("exists");
    const a = (await store.get(ART_ID))!;
    expect(a.draftUnits).toHaveLength(1);
    expect(a.draftUnits[0]!.markdown).toBe("Draft text of unit 1.");
    expect(a.progress).toEqual({ step: "drafting", done: 1, total: 3 });
  });

  it("finishes writing -> drafted with the revision, clears the draft units, and ignores a repeat", async () => {
    await store.createRequested(newArticle());
    await store.begin(ART_ID, T0);
    await store.saveUnit(ART_ID, unit(1), 1, T0);
    const done = await store.finish({ articleId: ART_ID, revision: revision(1), status: "drafted", at: LATER, note: "checks passed" });
    expect(done).toBe("applied");
    const a = (await store.get(ART_ID))!;
    expect(a).toMatchObject({ status: "drafted", currentRevision: 1, draftUnits: [] });
    expect(a.progress).toBeUndefined();
    expect(await store.finish({ articleId: ART_ID, revision: revision(1), status: "drafted", at: LATER, note: "again" })).toBe("stale");
    expect(store.revisions).toHaveLength(1);
    expect((await store.latestRevision(ART_ID))!.revision).toBe(1);
    expect(await store.getRevision(ART_ID, 2)).toBeNull();
  });

  it("can end as held when the checks failed", async () => {
    await store.createRequested(newArticle());
    await store.begin(ART_ID, T0);
    expect(await store.finish({ articleId: ART_ID, revision: revision(1), status: "held", at: LATER, note: "C5 failed" })).toBe("applied");
    expect((await store.get(ART_ID))!.status).toBe("held");
  });

  it("fails from requested or writing, never from a finished article; retry keeps the work done so far", async () => {
    await store.createRequested(newArticle());
    await store.begin(ART_ID, T0);
    await store.saveOutline(ART_ID, goodOutline(), 3, T0);
    await store.saveUnit(ART_ID, unit(1), 3, T0);
    const failure = { kind: "rate_limited" as const, step: "unit-2", reason: "provider is rate limiting", at: LATER };
    expect(await store.fail(ART_ID, failure)).toBe("applied");
    expect(await store.fail(ART_ID, failure)).toBe("stale");
    expect((await store.get(ART_ID))!).toMatchObject({ status: "failed", failure: { step: "unit-2" } });

    expect(await store.retry(ART_ID, LATER)).toBe("applied");
    expect(await store.retry(ART_ID, LATER)).toBe("stale");
    const a = (await store.get(ART_ID))!;
    expect(a.status).toBe("requested");
    expect(a.failure).toBeUndefined();
    expect(a.outline).toBeDefined();
    expect(a.draftUnits.map((u) => u.unit)).toEqual([1]);

    await store.begin(ART_ID, LATER);
    await store.finish({ articleId: ART_ID, revision: revision(1), status: "drafted", at: LATER, note: "ok" });
    expect(await store.fail(ART_ID, failure)).toBe("stale");
  });

  it("lists by status, newest change first", async () => {
    await store.createRequested(newArticle());
    await store.createRequested(newArticle({ id: "art_22222222-2222-2222-2222-222222222222", topicId: "top_x", now: LATER }));
    await store.begin("art_22222222-2222-2222-2222-222222222222", LATER);
    expect((await store.list()).map((a) => a._id)).toEqual(["art_22222222-2222-2222-2222-222222222222", ART_ID]);
    expect((await store.list({ statuses: ["requested"] })).map((a) => a._id)).toEqual([ART_ID]);
  });
});

describe("PacketSource rules (in-memory twin)", () => {
  it("serves the packet with the highest version and lists only queued topics", async () => {
    const src = new MemoryPacketSource();
    const p1 = loadPacketFixture("sales-pipeline-template");
    src.packets.push(p1, { ...p1, packetVersion: 2, _id: "pkt_x_v2" });
    src.addTopic({ topicId: TOPIC_ID, siteId: "nafrok", displayKeyword: "Sales pipeline template", status: "queued", updatedAt: T0 });
    src.addTopic({ topicId: "top_other", siteId: "nafrok", displayKeyword: "other", status: "approved", updatedAt: T0 });
    expect((await src.getLatestPacket(TOPIC_ID))!.packetVersion).toBe(2);
    expect(await src.getLatestPacket("top_none")).toBeNull();
    expect((await src.listQueued(10)).map((t) => t.topicId)).toEqual([TOPIC_ID]);
  });

  it("makes exactly one change to a topic: queued -> written, once, by the system", async () => {
    const src = new MemoryPacketSource();
    src.addTopic({ topicId: TOPIC_ID, siteId: "nafrok", displayKeyword: "k", status: "queued", updatedAt: T0 });
    expect(await src.markWritten({ topicId: TOPIC_ID, articleId: ART_ID, at: LATER, note: "article drafted" })).toBe("applied");
    expect(await src.markWritten({ topicId: TOPIC_ID, articleId: ART_ID, at: LATER, note: "again" })).toBe("stale");
    const t = src.topics.get(TOPIC_ID)!;
    expect(t.status).toBe("written");
    expect(t.statusHistory).toEqual([{ from: "queued", to: "written", by: "system", note: `article drafted (${ART_ID})` }]);
    src.addTopic({ topicId: "top_b", siteId: "nafrok", displayKeyword: "b", status: "approved", updatedAt: T0 });
    expect(await src.markWritten({ topicId: "top_b", articleId: ART_ID, at: LATER, note: "x" })).toBe("stale");
  });
});
