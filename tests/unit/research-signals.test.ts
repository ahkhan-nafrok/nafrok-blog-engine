import { describe, expect, it } from "vitest";
import { observe, compare, snapshot } from "@/engines/research/scoring/signals";
import { currentQuery, evidenceTargets, isShortlistable, scoreTopic, type Scorable } from "@/engines/research/scoring/score";
import { evidenceFromSerp } from "@/engines/research/phase-a/evidence";
import { loadEngine1Config } from "@/lib/config/engine-1";
import type { SerpResponse } from "@/tools/serp/types";

const at = new Date("2027-01-04T00:30:00Z");
const seed = { phrase: "crm india", priority: 4, type: "evergreen" } as const;
const response: SerpResponse = {
  query: seed.phrase,
  country: "IN",
  language: "en",
  retrievedAt: at,
  features: [],
  organicResults: [],
  relatedSearches: ["crm automation", "CRM Automation"],
  peopleAlsoAsk: ["automation CRM?"],
};
const cfg = loadEngine1Config().thresholds.scoring;
const topic: Scorable = {
  displayKeyword: "crm automation",
  intent: "commercial",
  relevance: 5,
  allowTermMatch: true,
  sources: [{ kind: "serp_related", name: "Google", seenAt: at, priority: 4 }],
  competitionProxy: { value: 0.8, heavyDomainCount: 2, method: "proxy" },
};

describe("weekly search evidence", () => {
  it("rewards a concrete buyer task only for matching services", () => {
    const generic = { ...topic, displayKeyword: "crm india" };
    expect(scoreTopic(topic, cfg).score - scoreTopic(generic, cfg).score).toBeCloseTo(5);
    expect(scoreTopic({ ...topic, allowTermMatch: false }, cfg).score)
      .toBe(scoreTopic({ ...generic, allowTermMatch: false }, cfg).score);
    expect(isShortlistable({ ...topic, relevance: 3 })).toBe(false);
  });

  it("respects expiry and the Indian calendar year at rollover", () => {
    const midnight = new Date("2026-12-31T18:30:00Z");
    expect(currentQuery({ displayKeyword: "erp pricing 2026" }, midnight)).toBe(false);
    expect(currentQuery({ displayKeyword: "erp pricing 2027" }, midnight)).toBe(true);
    expect(currentQuery({ ...topic, expiresAt: midnight }, midnight)).toBe(false);
  });

  it("reserves evidence for distinct seeds and does not expand on retry", () => {
    const items = ["a","a","a","a","b"].map((cluster, i) => ({
      cluster, id: String(i), displayKeyword: String(i), measured: false, score: 90 - i,
    }));
    expect(evidenceTargets(items, 4)).toEqual(["0","4","1","2"]);
    items[0]!.measured = true;
    expect(evidenceTargets(items, 4)).toEqual(["4","1","2"]);
  });

  it("counts each seed once and skips stale or future observations", () => {
    const one = observe(seed, response, at, new Set())!;
    expect(one.terms).toEqual(["automation crm"]);
    expect(snapshot([one, one]).counts).toEqual([{ term: "automation crm", count: 1 }]);
    for (const delta of [-1, 2 * 86400000 + 1]) {
      expect(observe(seed, response, new Date(at.getTime() + delta), new Set())).toBeNull();
    }
  });
  it("compares only identical seed panels", () => {
    const a = { seed: "a", terms: ["crm"] };
    const b = { seed: "b", terms: ["crm"] };
    const now = snapshot([a, b]);
    expect(compare(now, snapshot([a])).get("crm")).toEqual({ seeds: 2 });
    expect(compare(now, snapshot([{ ...b, terms: ["erp"] }, a])).get("crm")).toEqual({
      seeds: 2,
      previous: 1,
    });
  });
  it("caps upside and never treats a single newly seen term as a surge", () => {
    const base = scoreTopic(topic, cfg).score;
    expect(
      scoreTopic(topic, { ...cfg, suggestionPoints: 0 }, { signal: { seeds: 5, previous: 0 } })
        .score,
    ).toBe(base);
    for (const [seeds, previous, delta] of [
      [1, 0, 2],
      [2, 2, 4],
      [3, 1, 6],
      [20, 19, 6],
    ] as const) {
      const result = scoreTopic(topic, cfg, { signal: { seeds, previous } });
      expect(result.score).toBe(base + delta);
      expect(result.breakdown).toHaveLength(5);
      expect(result.score).toBeLessThanOrEqual(100);
    }
    const full = {
      ...topic,
      sources: (["seed", "serp_paa", "serp_related", "feed"] as const).map((kind) => ({
        kind,
        name: "test",
        seenAt: at,
      })),
    };
    expect(scoreTopic(full, cfg, { signal: { seeds: 4, previous: 1 } }).score).toBe(
      scoreTopic(full, cfg).score,
    );
  });
  it("does not reward low relevance, missing service terms or navigational intent", () => {
    for (const changes of [
      { relevance: 3 },
      { allowTermMatch: false },
      { intent: "navigational" },
    ] as const) {
      const t = { ...topic, ...changes };
      expect(scoreTopic(t, cfg, { signal: { seeds: 5, previous: 0 } })).toEqual(scoreTopic(t, cfg));
    }
  });
  it("keeps provisional ranking stable on resume", () => {
    const provisional = { assumeCompetition: 0.5 };
    expect(scoreTopic(topic, cfg, provisional).score).toBe(
      scoreTopic({ ...topic, competitionProxy: undefined }, cfg, provisional).score,
    );
  });
  it("gives no free competition points to missing or unreadable domains", () => {
    const measure = (...domains: string[]) =>
      evidenceFromSerp(
        {
          ...response,
          organicResults: domains.map((domain, i) => ({
            position: i + 1,
            domain,
            url: "https://example.com",
            title: "",
            snippet: "",
          })),
        },
        ["big.com"],
        10,
      ).competitionProxy;
    expect(measure("unknown")).toBeUndefined();
    expect(measure("big.com", "small.com", "unknown")?.value).toBe(0.1);
  });
});
