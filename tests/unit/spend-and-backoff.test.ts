import { describe, expect, it } from "vitest";
import { backoffDelayMs, parseRetryAfterMs, remainingGapMs } from "@/lib/ratelimit/backoff";
import { Mutex } from "@/lib/ratelimit/mutex";
import { SpendMeter, evaluateSpend, startOfMonthUtc } from "@/lib/spend/meter";
import { MemoryUsageStore } from "../helpers/memory-usage-store";

describe("evaluateSpend", () => {
  it("null or zero cap is blocked (fail closed)", () => {
    expect(evaluateSpend(0, null).state).toBe("blocked");
    expect(evaluateSpend(0, 0).state).toBe("blocked");
  });
  it("ok below 80%, warn from 80%, blocked at 100%", () => {
    expect(evaluateSpend(0.79, 1).state).toBe("ok");
    expect(evaluateSpend(0.8, 1).state).toBe("warn");
    expect(evaluateSpend(0.99, 1).state).toBe("warn");
    expect(evaluateSpend(1, 1).state).toBe("blocked");
  });
  it("reserve pushes a call over the cap", () => {
    expect(evaluateSpend(0.9, 1, 0.2).state).toBe("blocked");
    expect(evaluateSpend(0.5, 1, 0.2).state).toBe("ok");
  });
});

describe("SpendMeter", () => {
  const now = new Date("2026-11-15T10:00:00Z");
  const row = (cost: number, at: string) => ({
    _id: at + cost, siteId: "nafrok", stage: "e1_label" as const, model: "m", inputTokens: 1, outputTokens: 1,
    estimatedCostUsd: cost, durationMs: 1, status: "ok" as const, createdAt: new Date(at),
  });
  it("only counts the current UTC month", async () => {
    const store = new MemoryUsageStore();
    store.rows.push(row(0.5, "2026-10-31T23:59:59Z"), row(0.2, "2026-11-01T00:00:00Z"));
    const meter = new SpendMeter({ store, getCapUsd: async () => 1, now: () => now });
    expect((await meter.status()).usedUsd).toBeCloseTo(0.2);
  });
  it("warn state blocks new batches but still allows single calls; blocked blocks both", async () => {
    const store = new MemoryUsageStore();
    store.rows.push(row(0.85, "2026-11-02T00:00:00Z"));
    const meter = new SpendMeter({ store, getCapUsd: async () => 1, now: () => now });
    expect((await meter.canStartBatch()).ok).toBe(false);
    expect((await meter.checkCall(0.01)).ok).toBe(true);
    store.rows.push(row(0.2, "2026-11-03T00:00:00Z"));
    expect((await meter.checkCall(0.01)).ok).toBe(false);
  });
  it("startOfMonthUtc", () => {
    expect(startOfMonthUtc(now).toISOString()).toBe("2026-11-01T00:00:00.000Z");
  });
});

describe("backoff helpers", () => {
  it("equal-jitter backoff grows and is capped", () => {
    expect(backoffDelayMs(1, 2000, 60000, () => 0)).toBe(1000);
    expect(backoffDelayMs(1, 2000, 60000, () => 1)).toBe(2000);
    expect(backoffDelayMs(3, 2000, 60000, () => 1)).toBe(8000);
    expect(backoffDelayMs(10, 2000, 60000, () => 1)).toBe(60000);
  });
  it("parses Retry-After seconds and dates, rejects junk", () => {
    const now = new Date("2026-11-05T10:00:00Z");
    expect(parseRetryAfterMs("7", now)).toBe(7000);
    expect(parseRetryAfterMs("Thu, 05 Nov 2026 10:00:30 GMT", now)).toBe(30000);
    expect(parseRetryAfterMs("soon", now)).toBeNull();
    expect(parseRetryAfterMs(null, now)).toBeNull();
  });
  it("remainingGapMs", () => {
    const now = new Date("2026-11-05T10:00:10Z");
    expect(remainingGapMs(null, now, 10)).toBe(0);
    expect(remainingGapMs(new Date("2026-11-05T10:00:04Z"), now, 10)).toBe(4000);
    expect(remainingGapMs(new Date("2026-11-05T09:00:00Z"), now, 10)).toBe(0);
  });
});

describe("Mutex", () => {
  it("keeps going after a failed task", async () => {
    const m = new Mutex();
    await expect(m.run(async () => { throw new Error("x"); })).rejects.toThrow("x");
    expect(await m.run(async () => 5)).toBe(5);
  });
});
