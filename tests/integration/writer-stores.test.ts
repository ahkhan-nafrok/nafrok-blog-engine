import { MongoClient, type Db } from "mongodb";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { MongoArticleStore } from "@/lib/db/articles.repo";
import { collectionsFor, type Collections } from "@/lib/db/collections";
import { ensureIndexes } from "@/lib/db/indexes";
import { MongoPacketSource } from "@/lib/db/packet-source";
import { loadPacketFixture } from "../helpers/packet-fixture";
import { ART_ID, T0, TOPIC_ID, goodOutline, newArticle, revision, unit } from "../helpers/writer-builders";

/**
 * Runs the same rules as tests/unit/writer-store.test.ts against a REAL MongoDB.
 * Only with MONGODB_DB containing "test":  $env:MONGODB_DB="nafrok_test"; npm run test:db
 */
const uri = process.env.MONGODB_URI;
const dbName = process.env.MONGODB_DB ?? "";
const enabled = Boolean(uri) && dbName.includes("test");

describe.skipIf(!enabled)("Engine 2 Mongo stores", () => {
  let client: MongoClient;
  let db: Db;
  let cols: Collections;
  let store: MongoArticleStore;
  let source: MongoPacketSource;
  const LATER = new Date("2026-11-25T10:05:00Z");

  beforeAll(async () => {
    client = await new MongoClient(uri!).connect();
    db = client.db(dbName);
    await ensureIndexes(db);
    cols = collectionsFor(db);
  });
  afterAll(async () => { await client?.close(); });
  beforeEach(async () => {
    await Promise.all([cols.articles.deleteMany({}), cols.articleRevisions.deleteMany({}), cols.topics.deleteMany({ _id: TOPIC_ID }), cols.topicPackets.deleteMany({ topicId: TOPIC_ID })]);
    store = new MongoArticleStore(cols, "nafrok");
    source = new MongoPacketSource(cols, "nafrok");
  });

  it("refuses a second article for the same topic and returns the first", async () => {
    expect((await store.createRequested(newArticle())).created).toBe(true);
    const again = await store.createRequested(newArticle({ id: "art_22222222-2222-2222-2222-222222222222" }));
    expect(again).toMatchObject({ created: false, article: { _id: ART_ID } });
    expect(await cols.articles.countDocuments({})).toBe(1);
  });

  it("applies every transition only from the expected status", async () => {
    await store.createRequested(newArticle());
    expect(await store.begin(ART_ID, T0)).toBe("applied");
    expect(await store.begin(ART_ID, T0)).toBe("stale");
    expect(await store.saveOutline(ART_ID, goodOutline(), 3, T0)).toBe("applied");
    expect(await store.saveUnit(ART_ID, unit(1), 3, T0)).toBe("applied");
    expect(await store.saveUnit(ART_ID, unit(1), 3, T0)).toBe("exists");
    expect(await store.fail(ART_ID, { kind: "technical", step: "unit-2", reason: "boom", at: LATER })).toBe("applied");
    expect(await store.fail(ART_ID, { kind: "technical", step: "unit-2", reason: "boom", at: LATER })).toBe("stale");
    const failed = (await store.get(ART_ID))!;
    expect(failed.statusHistory.map((s) => `${s.from}>${s.to}`)).toEqual(["null>requested", "requested>writing", "writing>failed"]);
    expect(await store.retry(ART_ID, LATER)).toBe("applied");
    const retried = (await store.get(ART_ID))!;
    expect(retried).toMatchObject({ status: "requested", draftUnits: [{ unit: 1 }] });
    expect(retried.failure).toBeUndefined();
  });

  it("finishes once: revision stored, article points at it, a repeat is stale and adds no second revision", async () => {
    await store.createRequested(newArticle());
    await store.begin(ART_ID, T0);
    expect(await store.finish({ articleId: ART_ID, revision: revision(1), status: "drafted", at: LATER, note: "ok" })).toBe("applied");
    expect(await store.finish({ articleId: ART_ID, revision: revision(1), status: "drafted", at: LATER, note: "ok" })).toBe("stale");
    expect(await cols.articleRevisions.countDocuments({})).toBe(1);
    expect(await store.get(ART_ID)).toMatchObject({ status: "drafted", currentRevision: 1, draftUnits: [] });
    expect((await store.latestRevision(ART_ID))!.revision).toBe(1);
  });

  it("reads the latest packet and makes the single queued -> written change", async () => {
    const p = loadPacketFixture("sales-pipeline-template");
    await cols.topicPackets.insertMany([p, { ...p, _id: "pkt_x_v2", packetVersion: 2 }]);
    await cols.topics.insertOne({
      _id: TOPIC_ID, siteId: "nafrok", displayKeyword: "Sales pipeline template", normKey: "sale pipelin templat", type: "evergreen",
      sources: [{ kind: "seed", name: "seed", seenAt: T0 }], evidence: [], scoreBreakdown: [], scoreReasons: [], status: "queued",
      statusHistory: [], timeSensitive: false, needsPrimarySource: false, researchRunId: "run_1", createdAt: T0, updatedAt: T0,
    } as never);
    expect((await source.getLatestPacket(TOPIC_ID))!.packetVersion).toBe(2);
    expect((await source.listQueued(10)).map((t) => t.topicId)).toEqual([TOPIC_ID]);
    expect(await source.markWritten({ topicId: TOPIC_ID, articleId: ART_ID, at: LATER, note: "article drafted" })).toBe("applied");
    expect(await source.markWritten({ topicId: TOPIC_ID, articleId: ART_ID, at: LATER, note: "again" })).toBe("stale");
    const t = (await cols.topics.findOne({ _id: TOPIC_ID }))!;
    expect(t.status).toBe("written");
    expect(t.statusHistory.at(-1)).toMatchObject({ from: "queued", to: "written", by: "system" });
  });
});
