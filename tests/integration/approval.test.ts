/**
 * Integration test for the M7 stores, against a TEST database only.
 *   npm run test:db
 * Safety: skipped unless MONGODB_DB contains "test". Uses a throwaway siteId and deletes everything it wrote.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applyDecision } from "@/engines/research/approval/decide";
import { closeClient, getDb } from "@/lib/db/client";
import { collectionsFor, type Collections } from "@/lib/db/collections";
import { MongoApprovalStore } from "@/lib/db/approval.repo";
import { MongoLoginAttemptStore } from "@/lib/db/auth.repo";
import { ensureIndexes } from "@/lib/db/indexes";
import type { ResearchRunDoc, TopicDoc } from "@/schemas";

const enabled = Boolean(process.env.MONGODB_URI && process.env.MONGODB_DB && /test/i.test(process.env.MONGODB_DB));
const siteId = `itest-${randomUUID().slice(0, 8)}`;
let cols: Collections;

const T0 = new Date("2026-11-13T10:00:00Z");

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
      cols.researchRuns.deleteMany({ siteId }),
      cols.authAttempts.deleteMany({ siteId }),
    ]);
  }
  await closeClient();
});

const run = (id: string, runKey: string): ResearchRunDoc => ({
  _id: id, siteId, runKey, trigger: "manual", status: "completed", startedAt: T0, configVersions: {}, counts: {},
  serpCallsUsed: 0, serpCallsByTier: {}, modelCalls: 0, inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0, errors: [],
});

const topic = (id: string, over: Partial<TopicDoc>): TopicDoc => ({
  _id: id, siteId, displayKeyword: id, normKey: id, type: "evergreen",
  sources: [{ kind: "seed", name: "seed", seenAt: T0 }], evidence: [], scoreBreakdown: [], scoreReasons: [],
  status: "shortlisted", statusHistory: [], timeSensitive: false, needsPrimarySource: false,
  researchRunId: `${siteId}-run`, createdAt: T0, updatedAt: T0, ...over,
});

describe.skipIf(!enabled)("MongoApprovalStore", () => {
  it("applies a decision once; the second identical decision is refused; history gets one admin entry", async () => {
    await cols.topics.insertOne(topic(`${siteId}-a`, {}));
    const store = new MongoApprovalStore(cols.topics, cols.researchRuns, siteId);
    const first = await applyDecision(store, { topicId: `${siteId}-a`, decision: "approve", note: "good", now: T0 });
    expect(first.kind).toBe("applied");
    const second = await applyDecision(store, { topicId: `${siteId}-a`, decision: "approve", now: T0 });
    expect(second).toEqual({ kind: "refused", reason: "not_allowed", status: "approved" });
    const doc = await cols.topics.findOne({ _id: `${siteId}-a` });
    expect(doc?.status).toBe("approved");
    expect(doc?.statusHistory).toEqual([{ from: "shortlisted", to: "approved", at: T0, by: "admin", note: "good" }]);
    expect(doc?.updatedAt).toEqual(T0);
  });

  it("two simultaneous decisions on the same topic: exactly one wins, the other is stale or refused", async () => {
    await cols.topics.insertOne(topic(`${siteId}-race`, {}));
    const store = new MongoApprovalStore(cols.topics, cols.researchRuns, siteId);
    const outcomes = await Promise.all([
      applyDecision(store, { topicId: `${siteId}-race`, decision: "approve", now: T0 }),
      applyDecision(store, { topicId: `${siteId}-race`, decision: "reject", now: T0 }),
    ]);
    expect(outcomes.filter((o) => o.kind === "applied")).toHaveLength(1);
    const doc = await cols.topics.findOne({ _id: `${siteId}-race` });
    expect(doc?.statusHistory).toHaveLength(1);
  });

  it("never touches another site's topic", async () => {
    await cols.topics.insertOne(topic(`${siteId}-other`, { siteId: `${siteId}-x` }));
    const store = new MongoApprovalStore(cols.topics, cols.researchRuns, siteId);
    expect(await applyDecision(store, { topicId: `${siteId}-other`, decision: "approve", now: T0 })).toEqual({ kind: "not_found" });
    await cols.topics.deleteMany({ siteId: `${siteId}-x` });
  });

  it("loads the shortlist best score first with its run key, and recent decisions newest first", async () => {
    await cols.researchRuns.insertOne(run(`${siteId}-run`, "weekly-itest"));
    await cols.topics.insertMany([
      topic(`${siteId}-s1`, { score: 50 }),
      topic(`${siteId}-s2`, { score: 80 }),
      topic(`${siteId}-r1`, { status: "rejected", updatedAt: new Date("2026-11-13T12:00:00Z") }),
      topic(`${siteId}-r2`, { status: "deferred", updatedAt: new Date("2026-11-13T13:00:00Z") }),
    ]);
    const page = await new MongoApprovalStore(cols.topics, cols.researchRuns, siteId).loadTopicsPage();
    const ids = page.shortlist.map((i) => i.topic._id).filter((id) => id.endsWith("-s1") || id.endsWith("-s2"));
    expect(ids).toEqual([`${siteId}-s2`, `${siteId}-s1`]);
    expect(page.shortlist.find((i) => i.topic._id === `${siteId}-s2`)?.runKey).toBe("weekly-itest");
    const decided = page.decided.map((i) => i.topic._id).filter((id) => id.endsWith("-r1") || id.endsWith("-r2"));
    expect(decided).toEqual([`${siteId}-r2`, `${siteId}-r1`]);
  });
});

describe.skipIf(!enabled)("MongoLoginAttemptStore", () => {
  it("counts only failures inside the window, per client, and clears them", async () => {
    const store = new MongoLoginAttemptStore(cols.authAttempts, siteId);
    await store.recordFailure("c1", new Date("2026-11-13T09:00:00Z"));
    await store.recordFailure("c1", new Date("2026-11-13T10:00:00Z"));
    await store.recordFailure("c2", new Date("2026-11-13T10:00:00Z"));
    expect(await store.countFailures("c1", new Date("2026-11-13T09:30:00Z"))).toBe(1);
    expect(await store.countFailures("c1", new Date("2026-11-13T08:00:00Z"))).toBe(2);
    await store.clearFailures("c1");
    expect(await store.countFailures("c1", new Date("2026-11-13T08:00:00Z"))).toBe(0);
    expect(await store.countFailures("c2", new Date("2026-11-13T08:00:00Z"))).toBe(1);
  });
});
