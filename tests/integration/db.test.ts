import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeClient, getDb } from "@/lib/db/client";
import { collectionsFor } from "@/lib/db/collections";
import { ensureIndexes } from "@/lib/db/indexes";
import { ensureRuntimeSettings } from "@/lib/db/settings";
import { newId } from "@/lib/ids";

// Uses a throwaway siteId so it can never touch real data, and refuses to run on a non-test database.
const siteId = `test-${Date.now()}`;
const now = new Date();

describe("mongodb integration", () => {
  beforeAll(async () => {
    const db = await getDb();
    if (!/test/i.test(db.databaseName)) {
      throw new Error(`Refusing to run: MONGODB_DB "${db.databaseName}" does not contain "test".`);
    }
    await ensureIndexes(db);
  });

  afterAll(async () => {
    const c = collectionsFor(await getDb());
    await Promise.all([
      c.topics.deleteMany({ siteId }),
      c.researchRuns.deleteMany({ siteId }),
      c.screenings.deleteMany({ siteId }),
      c.config.deleteMany({ siteId }),
    ]);
    await closeClient();
  });

  it("creates fail-closed settings and never overwrites them", async () => {
    const c = collectionsFor(await getDb());
    const first = await ensureRuntimeSettings(c.config, siteId, { monthlySpendCapUsd: 3 });
    expect(first.engine1Paused).toBe(true);
    await c.config.updateOne({ _id: first._id }, { $set: { engine1Paused: false } });
    const second = await ensureRuntimeSettings(c.config, siteId, { monthlySpendCapUsd: 99 });
    expect(second.engine1Paused).toBe(false);
    expect(second.monthlySpendCapUsd).toBe(3);
  });

  it("rejects a duplicate normKey and a duplicate runKey at the database level", async () => {
    const c = collectionsFor(await getDb());
    const runId = newId("run");
    await c.researchRuns.insertOne({
      _id: runId,
      siteId,
      runKey: "weekly-test",
      trigger: "manual",
      status: "running",
      startedAt: now,
      configVersions: {},
      counts: {},
      serpCallsUsed: 0,
      serpCallsByTier: {},
      modelCalls: 0,
      inputTokens: 0,
      outputTokens: 0,
      estimatedCostUsd: 0,
      errors: [],
    });
    await expect(
      c.researchRuns.insertOne({
        _id: newId("run"),
        siteId,
        runKey: "weekly-test",
        trigger: "manual",
        status: "running",
        startedAt: now,
        configVersions: {},
        counts: {},
        serpCallsUsed: 0,
        serpCallsByTier: {},
        modelCalls: 0,
        inputTokens: 0,
        outputTokens: 0,
        estimatedCostUsd: 0,
        errors: [],
      }),
    ).rejects.toThrow(/E11000/);

    const topic = (id: string) => ({
      _id: id,
      siteId,
      displayKeyword: "k",
      normKey: "k",
      type: "evergreen" as const,
      sources: [{ kind: "seed" as const, name: "s", seenAt: now }],
      evidence: [],
      scoreBreakdown: [],
      scoreReasons: [],
      status: "candidate" as const,
      statusHistory: [],
      timeSensitive: false,
      needsPrimarySource: false,
      researchRunId: runId,
      createdAt: now,
      updatedAt: now,
    });
    await c.topics.insertOne(topic(newId("top")));
    await expect(c.topics.insertOne(topic(newId("top")))).rejects.toThrow(/E11000/);
  });
});
