/**
 * Integration test for every Mongo store, against a TEST database only.
 *   npm run test:db
 * Safety: skipped unless MONGODB_DB contains "test". Uses a throwaway siteId and deletes everything it wrote.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeClient, getDb } from "@/lib/db/client";
import { collectionsFor, type Collections } from "@/lib/db/collections";
import { ensureIndexes } from "@/lib/db/indexes";
import { MongoSerpStore } from "@/lib/db/serp.repo";
import { MongoTopicStore } from "@/lib/db/topics.repo";
import { MongoUsageStore } from "@/lib/db/usage.repo";
import type { SearchLogDoc, SerpCacheDoc, UsageLogDoc } from "@/schemas";
import { screenAndRegister } from "@/tools/registry/screen";

const enabled = Boolean(process.env.MONGODB_URI && process.env.MONGODB_DB && /test/i.test(process.env.MONGODB_DB));
const siteId = `itest-${randomUUID().slice(0, 8)}`;
let cols: Collections;

beforeAll(async () => {
  if (!enabled) return;
  const db = await getDb();
  await ensureIndexes(db);
  cols = collectionsFor(db);
});

afterAll(async () => {
  if (enabled) {
    await Promise.all([
      cols.topics.deleteMany({ siteId }),
      cols.screenings.deleteMany({ siteId }),
      cols.usageLogs.deleteMany({ siteId }),
      cols.serpCache.deleteMany({ siteId }),
      cols.searchLogs.deleteMany({ siteId }),
    ]);
  }
  await closeClient();
});

const t = (iso: string) => new Date(iso);

describe.skipIf(!enabled)("MongoSerpStore", () => {
  const log = (p: Partial<SearchLogDoc> & Pick<SearchLogDoc, "_id" | "startedAt">): SearchLogDoc => ({
    siteId, runId: "run_a", tier: "p1_seed", queryHash: "h", query: "q", attempt: 1, durationMs: 5,
    outerStatus: 200, innerStatus: 200, errorHeader: null, errorCode: null, outcome: "ok",
    creditsCounted: 1, cacheHit: false, ...p,
  });

  it("round-trips the cache and respects expiry", async () => {
    const store = new MongoSerpStore(cols, siteId);
    const doc: SerpCacheDoc = {
      _id: `${siteId}-key1`, siteId, query: "q", country: "IN", language: "en", ttlKind: "seed", tier: "p1_seed",
      runId: "run_a", fetchedAt: t("2026-11-05T10:00:00Z"), expiresAt: t("2099-01-01T00:00:00Z"),
      parsed: { query: "q", country: "IN", language: "en", organicResults: [], relatedSearches: ["a"], peopleAlsoAsk: [], features: [], retrievedAt: t("2026-11-05T10:00:00Z") },
    };
    await store.putCache(doc);
    expect((await store.getCache(doc._id, t("2026-11-06T00:00:00Z")))?.parsed.relatedSearches).toEqual(["a"]);
    await store.putCache({ ...doc, expiresAt: t("2026-11-05T11:00:00Z") });
    expect(await store.getCache(doc._id, t("2026-11-06T00:00:00Z"))).toBeNull();
  });

  it("counts credits by filter, orders outcomes newest first, groups by tier", async () => {
    const store = new MongoSerpStore(cols, siteId);
    await cols.searchLogs.insertMany([
      log({ _id: `${siteId}-l1`, startedAt: t("2026-11-05T10:00:01Z"), outcome: "ok" }),
      log({ _id: `${siteId}-l2`, startedAt: t("2026-11-05T10:00:02Z"), outcome: "transient", tier: "p6_retry" }),
      log({ _id: `${siteId}-l3`, startedAt: t("2026-11-05T10:00:03Z"), outcome: "failed", tier: "p2_evidence" }),
      log({ _id: `${siteId}-l4`, startedAt: t("2026-11-05T10:00:04Z"), cacheHit: true, creditsCounted: 0 }),
    ]);
    expect(await store.creditsUsed({ runId: "run_a" })).toBe(3);
    expect(await store.creditsUsed({ runId: "run_a", tier: "p6_retry" })).toBe(1);
    expect(await store.creditsUsed({ since: t("2026-11-05T10:00:03Z") })).toBe(1);
    expect(await store.lastOutcomes("run_a", 3)).toEqual(["failed", "transient", "ok"]);
    expect(await store.creditsByTier("run_a")).toEqual({ p1_seed: 1, p6_retry: 1, p2_evidence: 1 });
    const rep = await store.report(t("2026-11-05T12:00:00Z"));
    expect(rep.month).toBe(3);
    expect(rep.monthCacheHits).toBe(1);
  });
});

describe.skipIf(!enabled)("MongoUsageStore", () => {
  const row = (id: string, at: string, over: Partial<UsageLogDoc> = {}): UsageLogDoc => ({
    _id: `${siteId}-${id}`, siteId, stage: "e1_label", model: "m", inputTokens: 10, outputTokens: 5,
    estimatedCostUsd: 0.01, durationMs: 3, status: "ok", createdAt: t(at), ...over,
  });
  it("sums spend, run totals, last call time and per-stage totals", async () => {
    const store = new MongoUsageStore(cols.usageLogs, siteId);
    await store.insert(row("u1", "2026-11-02T10:00:00Z", { runId: "run_u" }));
    await store.insert(row("u2", "2026-11-03T10:00:00Z", { runId: "run_u", estimatedCostUsd: 0.02, stage: "e1_brief" }));
    await store.insert(row("u3", "2026-11-04T10:00:00Z", { runId: "run_u", status: "refused_oversize", estimatedCostUsd: 0 }));
    await store.insert(row("u4", "2026-10-02T10:00:00Z"));
    expect(await store.spentUsdSince(t("2026-11-01T00:00:00Z"))).toBeCloseTo(0.03);
    expect(await store.runTotals("run_u")).toEqual({ calls: 2, costUsd: expect.closeTo(0.03) });
    expect((await store.lastCallAt())?.toISOString()).toBe("2026-11-03T10:00:00.000Z");
    const byStage = await store.byStageSince(t("2026-11-01T00:00:00Z"));
    expect(byStage.map((s) => s.stage)).toEqual(["e1_brief", "e1_label"]);
  });
});

describe.skipIf(!enabled)("MongoTopicStore + screenAndRegister", () => {
  const thresholds = { nearDuplicateMin: 0.8, cannibalizationMin: 0.6, rejectedCooldownDays: 90, deferredResurfaceDays: 30, stopwords: ["for", "the", "how", "to"] };
  const cand = (keyword: string) => ({ keyword, type: "evergreen" as const, source: { kind: "seed" as const, name: "seed", seenAt: t("2026-11-05T10:00:00Z") } });
  const go = (runId: string, keywords: string[], now = t("2026-11-05T10:00:00Z")) =>
    screenAndRegister({ store: new MongoTopicStore(cols, siteId), siteId, runId, candidates: keywords.map(cand), thresholds, trendingExpiryDays: 14, now });

  it("registers, is idempotent on resume, and rejects duplicates from later runs", async () => {
    const first = await go("run_t1", ["crm ca firms alpha", "erp marble business beta"]);
    expect(first.counts).toMatchObject({ registered: 2 });
    const again = await go("run_t1", ["crm ca firms alpha", "erp marble business beta"]);
    expect(again.counts).toMatchObject({ already_registered: 2 });
    expect(await cols.topics.countDocuments({ siteId })).toBe(2);
    expect(await cols.screenings.countDocuments({ siteId, runId: "run_t1" })).toBe(2);
    const later = await go("run_t2", ["crm ca firms alpha"]);
    expect(later.counts).toMatchObject({ rejected_R2: 1 });
  });

  it("revives a rejected topic after the cooldown on the same document, and keeps history", async () => {
    const store = new MongoTopicStore(cols, siteId);
    await go("run_t3", ["tally erp gamma"]);
    const doc = await cols.topics.findOne({ siteId, normKey: /gamma/ });
    expect(doc).not.toBeNull();
    await cols.topics.updateOne({ _id: doc!._id }, { $set: { status: "rejected", updatedAt: t("2026-06-01T00:00:00Z") }, $push: { statusHistory: { from: "candidate", to: "rejected", at: t("2026-06-01T00:00:00Z"), by: "admin" } } });
    const r = await go("run_t4", ["tally erp gamma"]);
    expect(r.registered[0]).toMatchObject({ topicId: doc!._id, origin: "revived" });
    const after = await cols.topics.findOne({ _id: doc!._id });
    expect(after).toMatchObject({ status: "candidate", researchRunId: "run_t4" });
    expect(after?.sources).toHaveLength(2);
    expect(after?.statusHistory.at(-1)).toMatchObject({ from: "rejected", to: "candidate" });
    expect(await store.reviveTopic({ id: doc!._id, runId: "x", sources: [], verdict: r.registered[0]!.verdict, at: new Date() })).toBe(false);
  });

  it("insertTopic reports 'exists' for a repeated normKey", async () => {
    const store = new MongoTopicStore(cols, siteId);
    const existing = await cols.topics.findOne({ siteId });
    expect(await store.insertTopic({ ...existing!, _id: `${siteId}-dup` })).toBe("exists");
  });

  it("expireStaleCandidates expires old candidates and records the history", async () => {
    const store = new MongoTopicStore(cols, siteId);
    await go("run_t5", ["zoho books delta"], t("2026-01-01T00:00:00Z"));
    const n = await store.expireStaleCandidates(t("2026-06-01T00:00:00Z"), t("2026-11-05T10:00:00Z"));
    expect(n).toBeGreaterThanOrEqual(1);
    const d = await cols.topics.findOne({ siteId, normKey: /delta/ });
    expect(d).toMatchObject({ status: "expired" });
    expect(d?.statusHistory.at(-1)).toMatchObject({ from: "candidate", to: "expired", by: "system" });
  });
});
