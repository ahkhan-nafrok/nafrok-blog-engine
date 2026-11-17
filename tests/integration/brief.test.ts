/**
 * Integration test for MongoBriefStore, against a TEST database only.
 *   npm run test:db
 * Safety: skipped unless MONGODB_DB contains "test". Uses a throwaway siteId and deletes everything it wrote.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MongoBriefStore } from "@/lib/db/brief.repo";
import { closeClient, getDb } from "@/lib/db/client";
import { collectionsFor, type Collections } from "@/lib/db/collections";
import { ensureIndexes } from "@/lib/db/indexes";
import type { TopicPacket } from "@/schemas";
import { makeTopic } from "../helpers/memory-brief-store";

const enabled = Boolean(process.env.MONGODB_URI && process.env.MONGODB_DB && /test/i.test(process.env.MONGODB_DB));
const siteId = `itest-${randomUUID().slice(0, 8)}`;
const T0 = new Date("2026-11-16T10:00:00Z");
let cols: Collections;
let store: MongoBriefStore;

beforeAll(async () => {
  if (!enabled) return;
  const db = await getDb();
  await ensureIndexes(db);
  cols = collectionsFor(db);
  store = new MongoBriefStore(cols, siteId);
});
afterAll(async () => {
  if (enabled) await Promise.all([cols.topics.deleteMany({ siteId }), cols.topicPackets.deleteMany({ siteId })]);
  await closeClient();
});

const packet = (topicId: string, v: number): TopicPacket =>
  ({
    _id: `pkt_${topicId}_v${v}`, packetVersion: v, topicId, siteId, createdAt: T0, models: ["m"], ruleVersions: {},
    workingTitle: "t", description: "d", targetReader: "r", searchIntent: "commercial", funnelStage: "consideration",
    topicType: "evergreen", timeSensitive: false, primaryKeyword: "k", secondaryKeywords: [], relatedQuestions: [],
    mustCover: [], mustAvoid: [], outlineGaps: [], keyFacts: [], angle: "a", suggestedCTA: "c", sources: [], riskFlags: [],
    metrics: { volume: "not measured", competitionProxy: { value: 0.5, method: "m", label: "proxy, not measured keyword difficulty" } },
    registryVerdict: { verdict: "OK", ruleId: "NONE", matchedTopicIds: [], similarity: null },
  }) as TopicPacket;

describe.skipIf(!enabled)("MongoBriefStore (test database)", () => {
  it("moves approved -> brief_ready once, and never from any other status", async () => {
    const id = "top_aaaaaaaa-0000-0000-0000-000000000001";
    await cols.topics.insertOne(makeTopic({ _id: id, siteId, normKey: `${siteId}-a`, status: "approved" }));
    expect(await store.markBriefReady({ topicId: id, packetVersion: 1, at: T0, note: "n" })).toBe("applied");
    expect(await store.markBriefReady({ topicId: id, packetVersion: 1, at: T0, note: "n" })).toBe("stale");
    const t = await store.getTopic(id);
    expect(t?.status).toBe("brief_ready");
    expect(t?.statusHistory.at(-1)).toMatchObject({ from: "approved", to: "brief_ready", by: "system" });
    expect(t?.brief).toMatchObject({ outcome: "ready", packetVersion: 1 });
  });

  it("records a failed attempt only while the topic is approved", async () => {
    const a = "top_aaaaaaaa-0000-0000-0000-000000000002";
    const b = "top_aaaaaaaa-0000-0000-0000-000000000003";
    await cols.topics.insertMany([
      makeTopic({ _id: a, siteId, normKey: `${siteId}-b`, status: "approved" }),
      makeTopic({ _id: b, siteId, normKey: `${siteId}-c`, status: "rejected" }),
    ]);
    const state = { outcome: "gate_failed" as const, at: T0, reasons: ["Q3: x"] };
    await store.recordBriefState(a, state);
    await store.recordBriefState(b, state);
    expect((await store.getTopic(a))?.brief?.outcome).toBe("gate_failed");
    expect((await store.getTopic(b))?.brief).toBeUndefined();
  });

  it("stores packets with a unique (topicId, version) and returns the latest", async () => {
    const id = "top_aaaaaaaa-0000-0000-0000-000000000004";
    expect(await store.latestPacketVersion(id)).toBe(0);
    expect(await store.insertPacket(packet(id, 1))).toBe("inserted");
    expect(await store.insertPacket(packet(id, 1))).toBe("exists");
    expect(await store.insertPacket({ ...packet(id, 2), _id: `pkt_${id}_v2` })).toBe("inserted");
    expect(await store.latestPacketVersion(id)).toBe(2);
    expect((await store.getLatestPacket(id))?.packetVersion).toBe(2);
  });
});
