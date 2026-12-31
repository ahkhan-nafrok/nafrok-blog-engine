import { describe, expect, it } from "vitest";
import { loadEngine1Config } from "@/lib/config/engine-1";
import { AzureModelClient } from "@/lib/ai/client";
import type { ModelTransport, TransportRequest, TransportResult } from "@/lib/ai/types";
import { SpendMeter } from "@/lib/spend/meter";
import { runPhaseA } from "@/engines/research/phase-a/run";
import type { PhaseADeps, StepApi } from "@/engines/research/phase-a/ports";
import { clusterOf, selectShortlist, type ShortlistItem } from "@/engines/research/scoring/score";
import { SerpBudgetError, SerpGateway, queryOutcomes } from "@/tools/serp/gateway";
import { SerpProviderError, type SearchAdapter, type SerpResponse } from "@/tools/serp/types";
import { MemoryResearchStore } from "../helpers/memory-research-store";
import { MemorySerpStore } from "../helpers/memory-serp-store";
import { MemoryUsageStore } from "../helpers/memory-usage-store";

const cfg = loadEngine1Config();
const NOW = new Date("2026-11-05T10:00:00Z");
const MIN = 60_000;

const okResponse = (query: string): SerpResponse => ({
  query,
  country: "IN",
  language: "en",
  organicResults: ["a-blog.com", "b-site.in", "wikipedia.org", "c.com", "d.com"].map((d, i) => ({
    position: i + 1,
    title: `${query} ${i}`,
    url: `https://${d}/p${i}`,
    domain: d,
    snippet: "",
  })),
  relatedSearches: ["crm pricing for distributors", "erp migration checklist"],
  peopleAlsoAsk: [`what is ${query}?`],
  features: ["people_also_ask"],
  retrievedAt: NOW,
});

/** Adapter whose behaviour can be switched during a test. */
function makeAdapter() {
  const state = { failFromCall: null as number | null, calls: 0 };
  const adapter: SearchAdapter = {
    async search({ query }) {
      state.calls++;
      if (state.failFromCall !== null && state.calls >= state.failFromCall) {
        throw new SerpProviderError("failed", "captcha", { errorCode: "captcha" });
      }
      return okResponse(query);
    },
  };
  return { adapter, state };
}

describe("queryOutcomes", () => {
  it("counts a retried query once, using its final attempt (rows are newest first)", () => {
    expect(
      queryOutcomes([
        { attempt: 2, outcome: "transient" },
        { attempt: 1, outcome: "transient" },
        { attempt: 1, outcome: "ok" },
        { attempt: 1, outcome: "failed" },
      ]),
    ).toEqual(["transient", "ok", "failed"]);
  });
});

describe("circuit breaker (per query, with a cool-down window)", () => {
  function gatewayWith(adapter: SearchAdapter) {
    const store = new MemorySerpStore();
    const clock = { t: NOW.getTime() };
    const gateway = new SerpGateway({
      adapter,
      store,
      now: () => new Date((clock.t += 1)),
      sleep: async () => {},
      config: { siteId: "nafrok", country: "IN", language: "en", limits: cfg.limits.serp, runCap: 240, weeklyCap: 300, monthlyCap: 2000 },
    });
    return { gateway, store, clock };
  }
  const q = (query: string) => ({ runId: "run_1", tier: "p1_seed" as const, query, ttlKind: "seed" as const });

  it("trips after 3 failed queries and releases after the window", async () => {
    const a = makeAdapter();
    a.state.failFromCall = 1;
    const { gateway, clock } = gatewayWith(a.adapter);
    for (const query of ["a", "b", "c"]) await expect(gateway.search(q(query))).rejects.toBeInstanceOf(SerpProviderError);
    await expect(gateway.search(q("d"))).rejects.toBeInstanceOf(SerpBudgetError);
    await expect(gateway.search(q("d"))).rejects.toMatchObject({ reason: "breaker" });

    clock.t += 11 * MIN;
    a.state.failFromCall = null;
    await expect(gateway.search(q("d"))).resolves.toBeTruthy();
  });

  it("a query that fails twice (attempt and retry) counts once", async () => {
    const transient = () => new SerpProviderError("transient", "inner status 502", { innerStatus: 502, outerStatus: 200 });
    let calls = 0;
    const adapter: SearchAdapter = {
      async search({ query }) {
        calls++;
        if (calls <= 4) throw transient(); // queries a and b: attempt plus retry, all transient
        return okResponse(query);
      },
    };
    const { gateway } = gatewayWith(adapter);
    await expect(gateway.search(q("a"))).rejects.toBeInstanceOf(SerpProviderError);
    await expect(gateway.search(q("b"))).rejects.toBeInstanceOf(SerpProviderError);
    // 4 failed attempts, but only 2 failed queries: not tripped
    await expect(gateway.search(q("c"))).resolves.toBeTruthy();
  });
});

describe("shortlist selection", () => {
  const item = (id: string, score: number, measured: boolean, cluster: string): ShortlistItem => ({
    id,
    score,
    relevance: 5,
    displayKeyword: id,
    measured,
    cluster,
  });

  it("ranks measured topics first and caps each cluster", () => {
    const items = [
      item("u1", 90, false, "z"),
      item("m1", 80, true, "x"),
      item("m2", 78, true, "x"),
      item("m3", 70, true, "y"),
      item("m4", 60, true, "w"),
      item("m5", 55, true, "x"), // third from cluster x: skipped
    ];
    expect(selectShortlist(items, 4)).toEqual(["m1", "m2", "m3", "m4"]);
    expect(selectShortlist(items, 5)).toEqual(["m1", "m2", "m3", "m4", "u1"]);
    expect(selectShortlist(items, 6, 3)).toEqual(["m1", "m2", "m3", "m4", "m5", "u1"]);
  });

  it("clusters by lowercased seed phrase, else by the topic id", () => {
    const base = { kind: "seed", name: "s", seenAt: NOW } as const;
    expect(clusterOf({ _id: "t1", sources: [{ ...base, seedPhrase: "  ERP   Cost India " }] } as never)).toBe("erp cost india");
    expect(clusterOf({ _id: "t2", sources: [{ ...base }] } as never)).toBe("t2");
  });
});

describe("Phase A recovery: a SERP failure mid-run, then a resume of the same run key", () => {
  it("fills the missing evidence on resume and ends completed", async () => {
    const store = new MemoryResearchStore();
    const serpStore = new MemorySerpStore();
    const usage = new MemoryUsageStore();
    const a = makeAdapter();
    const clock = { t: NOW.getTime() };
    const transport: ModelTransport = {
      async complete(req: TransportRequest): Promise<TransportResult> {
        const input = JSON.parse(req.user) as { keywords: Array<{ id: string; keyword: string }> };
        const items = input.keywords.map((k) => ({
          id: k.id,
          intent: /free|download/.test(k.keyword) ? "navigational" : "commercial",
          funnelStage: "consideration",
          angle: `Guide: ${k.keyword}`,
          relevance: /erp|crm/.test(k.keyword) ? 5 : 2,
          relevanceReason: "fits services",
          flags: [],
        }));
        return { text: JSON.stringify({ items }), inputTokens: 800, outputTokens: 300, finishReason: "stop" };
      },
    };
    const spend = new SpendMeter({ store: usage, getCapUsd: async () => 5, now: () => NOW });
    const deps = (): PhaseADeps => ({
      config: cfg,
      store,
      serp: new SerpGateway({
        adapter: a.adapter,
        store: serpStore,
        now: () => new Date((clock.t += 1)),
        sleep: async () => {},
        config: { siteId: "nafrok", country: "IN", language: "en", limits: cfg.limits.serp, runCap: 240, weeklyCap: 300, monthlyCap: 2000 },
      }),
      serpUsage: serpStore,
      model: new AzureModelClient({
        transport,
        usage,
        spend,
        siteId: "nafrok",
        deployments: { light: "gpt-6-luna", writer: "gpt-6.1-terra" },
        pricing: cfg.limits.pricing,
        retries: cfg.limits.retries,
        minGapSeconds: cfg.limits.spacing.minGapSeconds,
        runBudget: { maxModelCalls: 60, maxCostUsd: 0.5 },
        now: () => NOW,
        sleep: async () => {},
      }),
      spend,
      usage,
      isPaused: async () => false,
      now: () => NOW,
    });
    const steps: StepApi = {
      run: async (_name, fn) => JSON.parse(JSON.stringify((await fn()) ?? null)),
      sleep: async () => {},
    };
    const params = { runKey: "weekly-test", trigger: "manual" as const, maxSeeds: 3, evidenceTopN: 6, shortlistSize: 4 };
    const measured = async (runId: string) => (await store.topicsForRun(runId)).filter((t) => t.competitionProxy !== undefined).length;

    // Run 1: the 3 seed queries succeed (calls 1 to 3), every later call fails.
    a.state.failFromCall = 4;
    const r1 = await runPhaseA(async () => deps(), steps, params);
    expect(r1.outcome).toBe("finished");
    if (r1.outcome !== "finished") return;
    expect(r1.status).toBe("partial_serp_failure");
    const m1 = await measured(r1.runId);
    const calls1 = a.state.calls;

    // The provider recovers and the cool-down passes; the same run key resumes.
    a.state.failFromCall = null;
    clock.t += 11 * MIN;
    const r2 = await runPhaseA(async () => deps(), steps, params);
    expect(r2.outcome).toBe("finished");
    if (r2.outcome !== "finished") return;
    expect(r2.runId).toBe(r1.runId);
    expect(r2.resumed).toBe(true);
    expect(r2.status).toBe("completed");
    expect(a.state.calls).toBeGreaterThan(calls1);
    expect(await measured(r2.runId)).toBeGreaterThan(m1);

    // A completed run is not repeated.
    const r3 = await runPhaseA(async () => deps(), steps, params);
    expect(r3.outcome).toBe("already_done");
  });
});
