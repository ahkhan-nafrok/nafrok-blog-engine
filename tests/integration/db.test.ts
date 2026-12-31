import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeClient, getDb } from "../helpers/integration-db";
import { collectionsFor } from "@/lib/db/collections";
import { ensureIndexes } from "@/lib/db/indexes";
import { ensureRuntimeSettings } from "@/lib/db/settings";
import { newId } from "@/lib/ids";

const siteId = `test-${Date.now()}`;
const now = new Date();

describe("mongodb integration", () => {
  beforeAll(async () => {
    const db = await getDb();
    await ensureIndexes(db);
  });

  afterAll(closeClient);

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
