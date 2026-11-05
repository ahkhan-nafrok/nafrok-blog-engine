import { describe, expect, it } from "vitest";
import { loadEngine1Config } from "@/lib/config/engine-1";
import {
  SerpBudgetError,
  SerpGateway,
  cacheKey,
  runStatusForBudgetReason,
  startOfMonthUtc,
  startOfWeekUtc,
  type SerpGatewayConfig,
  type SerpStore,
} from "@/tools/serp/gateway";
import {
  SerpProviderError,
  type SearchAdapter,
  type SerpResponse,
} from "@/tools/serp/types";
import type { SearchLogDoc, SerpCacheDoc, SerpOutcome, SerpTier } from "@/schemas";

const NOW = new Date("2026-11-04T10:00:00Z"); // a Wednesday

class MemoryStore implements SerpStore {
  cache = new Map<string, SerpCacheDoc>();
  logs: SearchLogDoc[] = [];
  async getCache(key: string, now: Date) {
    const d = this.cache.get(key);
    return d && d.expiresAt > now ? d : null;
  }
  async putCache(doc: SerpCacheDoc) {
    this.cache.set(doc._id, doc);
  }
  async logAttempt(doc: SearchLogDoc) {
    this.logs.push(doc);
  }
  async creditsUsed(f: { runId?: string; tier?: SerpTier; since?: Date }) {
    return this.logs.filter(
      (l) =>
        l.creditsCounted === 1 &&
        (f.runId === undefined || l.runId === f.runId) &&
        (f.tier === undefined || l.tier === f.tier) &&
        (f.since === undefined || l.startedAt >= f.since),
    ).length;
  }
  async lastOutcomes(runId: string, limit: number): Promise<SerpOutcome[]> {
    return this.logs
      .filter((l) => l.runId === runId && !l.cacheHit)
      .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())
      .slice(0, limit)
      .map((l) => l.outcome);
  }
}

const okResponse = (query: string, results = 1): SerpResponse => ({
  query,
  country: "IN",
  language: "en",
  organicResults: Array.from({ length: results }, (_, i) => ({
    position: i + 1,
    title: "t",
    url: `https://a${i}.com/x`,
    domain: `a${i}.com`,
    snippet: "",
  })),
  relatedSearches: [],
  peopleAlsoAsk: [],
  features: [],
  retrievedAt: NOW,
});

function setup(
  script: Array<SerpResponse | SerpProviderError>,
  over: Partial<SerpGatewayConfig> = {},
  limitsOver: (l: SerpGatewayConfig["limits"]) => void = () => {},
) {
  const limits = structuredClone(loadEngine1Config().limits.serp);
  limitsOver(limits);
  const store = new MemoryStore();
  let calls = 0;
  let clock = NOW.getTime();
  const adapter: SearchAdapter = {
    async search() {
      const next = script[Math.min(calls, script.length - 1)];
      calls++;
      if (!next) throw new Error("script empty");
      if (next instanceof SerpProviderError) throw next;
      return next;
    },
  };
  const sleeps: number[] = [];
  let n = 0;
  const gateway = new SerpGateway({
    adapter,
    store,
    now: () => new Date((clock += 10)),
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    makeId: () => `log_${++n}`,
    config: {
      siteId: "nafrok",
      country: "IN",
      language: "en",
      limits,
      runCap: 240,
      weeklyCap: 300,
      monthlyCap: 2000,
      ...over,
    },
  });
  return { gateway, store, sleeps, calls: () => calls };
}

const q = (query: string, tier: SerpTier = "p1_seed") => ({
  runId: "run_1",
  tier,
  query,
  ttlKind: "seed" as const,
});

describe("cache", () => {
  it("normalizes the key", () => {
    expect(cacheKey("nafrok", "ERP  cost India", "IN", "en")).toBe(cacheKey("nafrok", "erp cost india", "in", "EN"));
    expect(cacheKey("nafrok", "a", "IN", "en")).not.toBe(cacheKey("other", "a", "IN", "en"));
  });

  it("a repeat query is a cache hit that costs nothing", async () => {
    const { gateway, store, calls } = setup([okResponse("erp cost india")]);
    const a = await gateway.search(q("erp cost india"));
    const b = await gateway.search(q("ERP  cost India"));
    expect(a.fromCache).toBe(false);
    expect(b.fromCache).toBe(true);
    expect(calls()).toBe(1);
    expect(await store.creditsUsed({})).toBe(1);
    expect(store.logs.map((l) => l.cacheHit)).toEqual([false, true]);
    expect(store.logs[1]?.creditsCounted).toBe(0);
  });

  it("useCache:false forces a live call", async () => {
    const { gateway, calls } = setup([okResponse("x")]);
    await gateway.search(q("x"));
    await gateway.search({ ...q("x"), useCache: false });
    expect(calls()).toBe(2);
  });

  it("caches an empty result for one day, so it is not re-billed", async () => {
    const { gateway, store, calls } = setup([okResponse("x", 0)]);
    const r = await gateway.search(q("x"));
    expect(r.response.organicResults).toHaveLength(0);
    expect(store.cache.size).toBe(1);
    expect(store.logs[0]?.outcome).toBe("empty");
    const doc = [...store.cache.values()][0]!;
    expect((doc.expiresAt.getTime() - doc.fetchedAt.getTime()) / 86_400_000).toBe(1);
    const again = await gateway.search(q("x"));
    expect(again.fromCache).toBe(true);
    expect(calls()).toBe(1);
    expect(await store.creditsUsed({})).toBe(1);
  });

  it("never caches a failed response", async () => {
    const { gateway, store } = setup([new SerpProviderError("failed", "bad")]);
    await expect(gateway.search(q("x"))).rejects.toBeInstanceOf(SerpProviderError);
    expect(store.cache.size).toBe(0);
  });

  it("sets expiry from the ttl kind", async () => {
    const { gateway, store } = setup([okResponse("x")]);
    await gateway.search({ ...q("x"), ttlKind: "trending" });
    const doc = [...store.cache.values()][0]!;
    const days = (doc.expiresAt.getTime() - doc.fetchedAt.getTime()) / 86_400_000;
    expect(days).toBe(2);
  });
});

describe("caps", () => {
  it("stops at the run cap", async () => {
    const { gateway } = setup([okResponse("x")], { runCap: 2 });
    await gateway.search(q("a"));
    await gateway.search(q("b"));
    await expect(gateway.search(q("c"))).rejects.toMatchObject({ reason: "run_cap" });
  });

  it("stops a tier at its own cap while other tiers keep working", async () => {
    const { gateway } = setup([okResponse("x")], {}, (l) => {
      l.tiers.p5_trending.cap = 1;
      l.tiers.p5_trending.planned = 1;
    });
    await gateway.search(q("a", "p5_trending"));
    await expect(gateway.search(q("b", "p5_trending"))).rejects.toMatchObject({ reason: "tier_cap" });
    await expect(gateway.search(q("c", "p2_evidence"))).resolves.toBeTruthy();
  });

  it("treats an unset weekly or monthly cap as zero (fail closed)", async () => {
    await expect(setup([okResponse("x")], { weeklyCap: null }).gateway.search(q("a"))).rejects.toMatchObject({
      reason: "weekly_cap",
    });
    await expect(setup([okResponse("x")], { monthlyCap: null }).gateway.search(q("a"))).rejects.toMatchObject({
      reason: "monthly_cap",
    });
  });

  it("enforces the weekly cap across runs", async () => {
    const { gateway } = setup([okResponse("x")], { weeklyCap: 2 });
    await gateway.search({ ...q("a"), runId: "run_1" });
    await gateway.search({ ...q("b"), runId: "run_2" });
    await expect(gateway.search({ ...q("c"), runId: "run_3" })).rejects.toMatchObject({ reason: "weekly_cap" });
  });

  it("maps budget reasons to run statuses", () => {
    expect(runStatusForBudgetReason("breaker")).toBe("partial_serp_failure");
    expect(runStatusForBudgetReason("weekly_cap")).toBe("stopped_serp_cap");
    expect(runStatusForBudgetReason("run_cap")).toBe("stopped_serp_cap");
    expect(runStatusForBudgetReason("tier_cap")).toBeNull();
  });

  it("computes UTC week and month starts", () => {
    expect(startOfWeekUtc(NOW).toISOString()).toBe("2026-11-02T00:00:00.000Z");
    expect(startOfWeekUtc(new Date("2026-11-08T23:59:00Z")).toISOString()).toBe("2026-11-02T00:00:00.000Z");
    expect(startOfMonthUtc(NOW).toISOString()).toBe("2026-11-01T00:00:00.000Z");
  });
});

describe("retry and breaker", () => {
  const transient = () => new SerpProviderError("transient", "inner status 502", { innerStatus: 502, outerStatus: 200 });

  it("retries a transient failure once, under the retry tier, after the configured delay", async () => {
    const { gateway, store, sleeps, calls } = setup([transient(), okResponse("x")]);
    const r = await gateway.search(q("x"));
    expect(r.fromCache).toBe(false);
    expect(calls()).toBe(2);
    expect(sleeps).toEqual([loadEngine1Config().limits.serp.retryDelayMs]);
    expect(loadEngine1Config().limits.serp.retryDelayMs).toBeGreaterThanOrEqual(15_000); // provider rejects a retry inside 15 s
    expect(store.logs.map((l) => [l.attempt, l.tier, l.outcome, l.creditsCounted])).toEqual([
      [1, "p1_seed", "transient", 1],
      [2, "p6_retry", "ok", 1],
    ]);
    expect(store.logs[0]?.innerStatus).toBe(502);
  });

  it("does not retry twice", async () => {
    const { gateway, calls } = setup([transient()]);
    await expect(gateway.search(q("x"))).rejects.toBeInstanceOf(SerpProviderError);
    expect(calls()).toBe(2);
  });

  it("never retries a blocked error", async () => {
    const { gateway, calls } = setup([new SerpProviderError("blocked", "inner status 403")]);
    await expect(gateway.search(q("x"))).rejects.toMatchObject({ outcome: "blocked" });
    expect(calls()).toBe(1);
  });

  it("surfaces the original error when the retry allowance is used up", async () => {
    const { gateway, calls } = setup([transient()], {}, (l) => {
      l.tiers.p6_retry.cap = 1;
      l.tiers.p6_retry.planned = 1;
    });
    // first query uses the single retry credit
    await expect(gateway.search(q("a"))).rejects.toBeInstanceOf(SerpProviderError);
    const before = calls();
    // second query: retry would exceed the allowance -> original provider error, no extra call
    await expect(gateway.search({ ...q("b"), runId: "run_9" })).rejects.toBeInstanceOf(SerpProviderError);
    expect(calls()).toBe(before + 2);
  });

  it("trips the breaker after 3 consecutive failed attempts and a success resets it", async () => {
    const failing = setup([new SerpProviderError("failed", "bad")]);
    for (const query of ["a", "b", "c"]) {
      await expect(failing.gateway.search(q(query))).rejects.toBeInstanceOf(SerpProviderError);
    }
    await expect(failing.gateway.search(q("d"))).rejects.toBeInstanceOf(SerpBudgetError);
    await expect(failing.gateway.search(q("d"))).rejects.toMatchObject({ reason: "breaker" });

    const mixed = setup([
      new SerpProviderError("failed", "bad"),
      new SerpProviderError("failed", "bad"),
      okResponse("c"),
      new SerpProviderError("failed", "bad"),
    ]);
    await expect(mixed.gateway.search(q("a"))).rejects.toBeTruthy();
    await expect(mixed.gateway.search(q("b"))).rejects.toBeTruthy();
    await expect(mixed.gateway.search(q("c"))).resolves.toBeTruthy();
    await expect(mixed.gateway.search(q("d"))).rejects.toBeInstanceOf(SerpProviderError);
  });

  it("cache hits still work while the breaker is open", async () => {
    const { gateway, store } = setup([okResponse("a"), new SerpProviderError("failed", "bad")]);
    await gateway.search(q("a"));
    for (const query of ["b", "c", "d"]) await expect(gateway.search(q(query))).rejects.toBeTruthy();
    await expect(gateway.search(q("e"))).rejects.toMatchObject({ reason: "breaker" });
    const hit = await gateway.search(q("a"));
    expect(hit.fromCache).toBe(true);
    expect(store.logs.at(-1)?.cacheHit).toBe(true);
  });
});

describe("runBatch", () => {
  it("returns all entries, sleeping gapMs between live calls only", async () => {
    const { gateway, sleeps } = setup([okResponse("x")]);
    await gateway.search(q("b")); // pre-warm the cache for "b"
    const items = ["a", "b", "c"].map((query) => ({ query, tier: "p1_seed" as const, ttlKind: "seed" as const }));
    const r = await gateway.runBatch("run_1", items);
    expect(r.stoppedBy).toBeNull();
    expect(r.entries.map((e) => [e.query, e.fromCache, e.error])).toEqual([
      ["a", false, null],
      ["b", true, null],
      ["c", false, null],
    ]);
    expect(sleeps).toEqual([1500]);
  });

  it("stops the batch on a run cap but only skips a tier that hit its cap", async () => {
    const run = setup([okResponse("x")], { runCap: 2 });
    const items = ["a", "b", "c", "d"].map((query) => ({ query, tier: "p1_seed" as const, ttlKind: "seed" as const }));
    const r = await run.gateway.runBatch("run_1", items);
    expect(r.stoppedBy).toBe("run_cap");
    expect(r.entries.map((e) => e.error)).toEqual([null, null, "run_cap"]);

    const tier = setup([okResponse("x")], {}, (l) => {
      l.tiers.p5_trending.cap = 1;
      l.tiers.p5_trending.planned = 1;
    });
    const mixed = await tier.gateway.runBatch("run_1", [
      { query: "a", tier: "p5_trending", ttlKind: "trending" },
      { query: "b", tier: "p5_trending", ttlKind: "trending" },
      { query: "c", tier: "p2_evidence", ttlKind: "evidence" },
    ]);
    expect(mixed.stoppedBy).toBeNull();
    expect(mixed.entries.map((e) => e.error)).toEqual([null, "tier_cap", null]);
  });

  it("records provider failures per entry and carries on", async () => {
    const { gateway } = setup([new SerpProviderError("blocked", "403"), okResponse("x")]);
    const r = await gateway.runBatch("run_1", [
      { query: "a", tier: "p1_seed", ttlKind: "seed" },
      { query: "b", tier: "p1_seed", ttlKind: "seed" },
    ]);
    expect(r.entries[0]?.error).toBe("blocked: 403");
    expect(r.entries[1]?.error).toBeNull();
  });
});