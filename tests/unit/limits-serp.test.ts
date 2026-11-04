import { describe, expect, it } from "vitest";
import { loadEngine1Config } from "@/lib/config/engine-1";
import { SERP_TIERS } from "@/schemas";

describe("limits.json serp block", () => {
  const { limits } = loadEngine1Config();

  it("has the doubled per-run cap and a breaker of 3", () => {
    expect(limits.runBudget.maxSerpCalls).toBe(240);
    expect(limits.serp.failureBreaker).toBe(3);
  });

  it("defines every tier and each plan fits its cap", () => {
    for (const tier of SERP_TIERS) {
      const t = limits.serp.tiers[tier];
      expect(t.planned).toBeLessThanOrEqual(t.cap);
    }
  });

  it("research tiers can reach but not exceed the run cap in total", () => {
    const research = ["p1_seed", "p2_evidence", "p3_paa", "p4_variants", "p5_trending", "p6_retry"] as const;
    const planned = research.reduce((n, k) => n + limits.serp.tiers[k].planned, 0);
    const caps = research.reduce((n, k) => n + limits.serp.tiers[k].cap, 0);
    expect(planned).toBe(185);
    expect(caps).toBeGreaterThanOrEqual(limits.runBudget.maxSerpCalls);
  });
});