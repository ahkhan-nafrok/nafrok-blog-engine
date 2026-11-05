import { describe, expect, it } from "vitest";
import { loadEngine1Config } from "@/lib/config/engine-1";
import {
  EMPTY_RESPONSE_TTL_MS,
  SerpGateway,
  cacheKey,
  type SerpGatewayConfig,
} from "@/tools/serp/gateway";
import type { SearchAdapter, SerpResponse } from "@/tools/serp/types";
import { MemorySerpStore } from "../helpers/memory-serp-store";

const cfg = loadEngine1Config();
const config: SerpGatewayConfig = {
  siteId: "nafrok",
  country: "IN",
  language: "en",
  limits: cfg.limits.serp,
  runCap: 240,
  weeklyCap: 300,
  monthlyCap: 2000,
};

function resp(query: string, n: number): SerpResponse {
  return {
    query,
    country: "IN",
    language: "en",
    organicResults: Array.from({ length: n }, (_, i) => ({
      position: i + 1,
      title: `t${i}`,
      url: `https://example${i}.com/`,
      domain: `example${i}.com`,
      snippet: "",
    })),
    relatedSearches: [],
    peopleAlsoAsk: [],
    features: [],
    retrievedAt: new Date(),
  };
}

function setup(results: number, clock: { t: Date }) {
  const calls: string[] = [];
  const adapter: SearchAdapter = {
    async search(i) {
      calls.push(i.query);
      return resp(i.query, results);
    },
  };
  const store = new MemorySerpStore();
  const gw = new SerpGateway({
    adapter,
    store,
    config,
    now: () => clock.t,
    sleep: async () => undefined,
  });
  return { gw, store, calls };
}

describe("cache variants", () => {
  it("default key is unchanged, phaseB key differs", () => {
    const a = cacheKey("nafrok", "ERP cost", "IN", "en");
    expect(a).toBe(cacheKey("nafrok", "erp  cost", "in", "EN", "p1"));
    expect(cacheKey("nafrok", "ERP cost", "IN", "en", "phaseB")).not.toBe(a);
  });

  it("Phase B never reads a discovery cache entry", async () => {
    const clock = { t: new Date("2026-11-05T10:00:00Z") };
    const { gw, calls } = setup(3, clock);
    await gw.search({ runId: "run_1", tier: "p2_evidence", query: "erp cost", ttlKind: "evidence" });
    const b = await gw.search({ runId: "brief-top_1", tier: "phase_b", query: "erp cost", ttlKind: "phaseB" });
    expect(b.fromCache).toBe(false);
    expect(calls).toHaveLength(2);
  });

  it("Phase B does not overwrite the discovery entry", async () => {
    const clock = { t: new Date("2026-11-05T10:00:00Z") };
    const { gw, store } = setup(3, clock);
    await gw.search({ runId: "run_1", tier: "p2_evidence", query: "erp cost", ttlKind: "evidence" });
    await gw.search({ runId: "brief-top_1", tier: "phase_b", query: "erp cost", ttlKind: "phaseB" });
    const k = cacheKey("nafrok", "erp cost", "IN", "en");
    expect(store.cache.get(k)?.ttlKind).toBe("evidence");
    expect(store.cache.size).toBe(2);
  });

  it("Phase B reuse is limited to the same brief, and to one hour", async () => {
    const clock = { t: new Date("2026-11-05T10:00:00Z") };
    const { gw, calls } = setup(3, clock);
    const q = { tier: "phase_b" as const, query: "erp cost", ttlKind: "phaseB" as const };
    await gw.search({ runId: "brief-top_1", ...q });
    expect((await gw.search({ runId: "brief-top_1", ...q })).fromCache).toBe(true);
    expect((await gw.search({ runId: "brief-top_2", ...q })).fromCache).toBe(false);
    clock.t = new Date(clock.t.getTime() + 61 * 60_000);
    expect((await gw.search({ runId: "brief-top_1", ...q })).fromCache).toBe(false);
    expect(calls).toHaveLength(3);
  });
});

describe("empty responses", () => {
  it("are cached for one day so they are not re-billed", async () => {
    const clock = { t: new Date("2026-11-05T10:00:00Z") };
    const { gw, store, calls } = setup(0, clock);
    const q = { runId: "run_1", tier: "p1_seed" as const, query: "zzz nothing", ttlKind: "seed" as const };
    const first = await gw.search(q);
    expect(first.fromCache).toBe(false);
    const doc = [...store.cache.values()][0];
    expect(doc?.expiresAt.getTime()).toBe(clock.t.getTime() + EMPTY_RESPONSE_TTL_MS);
    expect((await gw.search(q)).fromCache).toBe(true);
    expect(calls).toHaveLength(1);
    expect(await store.creditsUsed({})).toBe(1);
    clock.t = new Date(clock.t.getTime() + EMPTY_RESPONSE_TTL_MS + 1000);
    expect((await gw.search(q)).fromCache).toBe(false);
    expect(calls).toHaveLength(2);
  });
});
