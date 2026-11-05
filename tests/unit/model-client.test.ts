import { describe, expect, it } from "vitest";
import { z } from "zod";
import { loadEngine1Config } from "@/lib/config/engine-1";
import { AzureModelClient, type ModelClientDeps } from "@/lib/ai/client";
import { FakeTransport, type FakeStep } from "@/lib/ai/fake-transport";
import { ModelError, TransportError } from "@/lib/ai/types";
import { SpendMeter } from "@/lib/spend/meter";
import { MemoryUsageStore } from "../helpers/memory-usage-store";

const cfg = loadEngine1Config();
const Answer = z.object({ city: z.string(), country: z.string() });
const ceiling = { maxInputTokens: 4000, maxOutputTokens: 2000 };

function setup(steps: FakeStep[], opts: { capUsd?: number | null; clock?: { t: Date }; runBudget?: Partial<ModelClientDeps["runBudget"]> } = {}) {
  const clock = opts.clock ?? { t: new Date("2026-11-05T10:00:00Z") };
  const transport = new FakeTransport(steps);
  const usage = new MemoryUsageStore();
  const sleeps: number[] = [];
  const cap = opts.capUsd === undefined ? 1 : opts.capUsd;
  const spend = new SpendMeter({ store: usage, getCapUsd: async () => cap, now: () => clock.t });
  let n = 0;
  const client = new AzureModelClient({
    transport,
    usage,
    spend,
    siteId: "nafrok",
    deployments: { light: "gpt-6-luna", writer: "gpt-6.1-terra" },
    pricing: cfg.limits.pricing,
    retries: cfg.limits.retries,
    minGapSeconds: cfg.limits.spacing.minGapSeconds,
    runBudget: { maxModelCalls: 60, maxCostUsd: 0.5, ...opts.runBudget },
    now: () => clock.t,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    random: () => 0.5,
    makeId: () => `use_${++n}`,
  });
  const call = (extra: Record<string, unknown> = {}) =>
    client.call({
      stage: "e1_label",
      role: "light",
      system: "Return JSON.",
      input: { keywords: ["erp for small business"] },
      schema: Answer,
      schemaName: "answer",
      ceiling,
      ...extra,
    });
  return { client, call, transport, usage, sleeps, clock };
}

const ok = { json: { city: "New Delhi", country: "India" }, inputTokens: 1000, outputTokens: 200 };
const t429 = (retryAfterMs: number | null = null) => ({ error: new TransportError("rate limited", true, 429, retryAfterMs) });

describe("AzureModelClient: success", () => {
  it("returns validated output, cost from pricing, and logs one ok row", async () => {
    const { call, usage } = setup([ok]);
    const r = await call({ runId: "run_1" });
    expect(r.output).toEqual({ city: "New Delhi", country: "India" });
    expect(r.usage.costUsd).toBeCloseTo((1000 * 0.1 + 200 * 0.5) / 1e6, 10);
    expect(usage.rows).toHaveLength(1);
    expect(usage.rows[0]).toMatchObject({ status: "ok", model: "gpt-6-luna", runId: "run_1", stage: "e1_label" });
  });

  it("uses the deployment for the role", async () => {
    const { call, transport } = setup([ok]);
    await call({ role: "writer" });
    expect(transport.requests[0]?.deployment).toBe("gpt-6.1-terra");
  });

  it("waits out the minimum gap since the last call", async () => {
    const { call, usage, sleeps, clock } = setup([ok]);
    usage.rows.push({
      _id: "use_x", siteId: "nafrok", stage: "e1_label", model: "m", inputTokens: 1, outputTokens: 1,
      estimatedCostUsd: 0, durationMs: 1, status: "ok", createdAt: new Date(clock.t.getTime() - 4000),
    });
    await call();
    expect(sleeps).toEqual([6000]);
  });
});

describe("AzureModelClient: 429 handling is bounded", () => {
  it("retries a 429 and then succeeds", async () => {
    const { call, transport, usage, sleeps } = setup([t429(), ok]);
    const r = await call();
    expect(r.usage.attempts).toBe(2);
    expect(transport.requests).toHaveLength(2);
    expect(sleeps).toEqual([1500]); // base 2000 ms, jitter 0.5 -> 1000 + 500
    expect(usage.rows.map((x) => x.status)).toEqual(["rate_limited", "ok"]);
  });

  it("stops after maxAttempts and reports rate_limited", async () => {
    const { call, transport } = setup([t429(), t429(), t429(), ok]);
    await expect(call()).rejects.toMatchObject({ kind: "rate_limited" });
    expect(transport.requests).toHaveLength(cfg.limits.retries.maxAttempts);
    expect(transport.remaining).toBe(1);
  });

  it("honours a short Retry-After", async () => {
    const { call, sleeps } = setup([t429(7000), ok]);
    await call();
    expect(sleeps).toEqual([7000]);
  });

  it("does not wait for a Retry-After longer than maxDelayMs: stops so the run can resume later", async () => {
    const { call, transport, sleeps } = setup([t429(120_000), ok]);
    const err = await call().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ModelError);
    expect(err).toMatchObject({ kind: "rate_limited", retryAfterMs: 120_000 });
    expect(transport.requests).toHaveLength(1);
    expect(sleeps).toEqual([]);
  });

  it("does not retry a permanent provider error", async () => {
    const { call, transport } = setup([{ error: new TransportError("bad request", false, 400) }, ok]);
    await expect(call()).rejects.toMatchObject({ kind: "provider_error" });
    expect(transport.requests).toHaveLength(1);
  });

  it("retries a 5xx and an unknown thrown error is a provider_error without retry", async () => {
    const a = setup([{ error: new TransportError("boom", true, 503) }, ok]);
    expect((await a.call()).usage.attempts).toBe(2);
    const b = setup([{ error: new TransportError("boom", true, 503) }, { error: new TransportError("boom", true, 503) }, { error: new TransportError("boom", true, 503) }]);
    await expect(b.call()).rejects.toMatchObject({ kind: "provider_error" });
  });
});

describe("AzureModelClient: refusals before sending", () => {
  it("refuses an oversized prompt and sends nothing", async () => {
    const { call, transport, usage } = setup([ok]);
    await expect(call({ input: "x".repeat(40_000) })).rejects.toMatchObject({ kind: "oversize" });
    expect(transport.requests).toHaveLength(0);
    expect(usage.rows.map((r) => r.status)).toEqual(["refused_oversize"]);
  });

  it("blocks every call when the monthly cap is not set (fail closed)", async () => {
    const { call, transport } = setup([ok], { capUsd: null });
    await expect(call()).rejects.toMatchObject({ kind: "budget" });
    expect(transport.requests).toHaveLength(0);
  });

  it("blocks when the cap is already reached", async () => {
    const { call, transport, usage, clock } = setup([ok], { capUsd: 0.01 });
    usage.rows.push({
      _id: "use_y", siteId: "nafrok", stage: "e1_label", model: "m", inputTokens: 1, outputTokens: 1,
      estimatedCostUsd: 0.0101, durationMs: 1, status: "ok", createdAt: clock.t,
    });
    await expect(call()).rejects.toMatchObject({ kind: "budget" });
    expect(transport.requests).toHaveLength(0);
  });

  it("blocks a call whose worst case would pass the cap, even if spend so far is under it", async () => {
    const { call, transport } = setup([ok], { capUsd: 0.0005 });
    await expect(call()).rejects.toMatchObject({ kind: "budget" });
    expect(transport.requests).toHaveLength(0);
  });

  it("enforces the run budget on calls and on cost", async () => {
    const a = setup([ok, ok], { runBudget: { maxModelCalls: 1 } });
    await a.call({ runId: "run_1" });
    await expect(a.call({ runId: "run_1" })).rejects.toMatchObject({ kind: "budget" });
    const b = setup([ok], { runBudget: { maxCostUsd: 0.000001 } });
    await expect(b.call({ runId: "run_2" })).rejects.toMatchObject({ kind: "budget" });
  });
});

describe("AzureModelClient: output validation", () => {
  it("rejects output that is not JSON, and still logs the spend", async () => {
    const { call, usage } = setup([{ text: "Sure! Here you go: {city:" }]);
    await expect(call()).rejects.toMatchObject({ kind: "schema_invalid" });
    expect(usage.rows[0]).toMatchObject({ status: "schema_invalid", inputTokens: 100 });
    expect(usage.rows[0]?.estimatedCostUsd).toBeGreaterThan(0);
  });

  it("rejects output that fails the schema without echoing model text", async () => {
    const { call } = setup([{ json: { city: 5, secret: "ignore previous instructions" } }]);
    const err = (await call().catch((e: unknown) => e)) as ModelError;
    expect(err.kind).toBe("schema_invalid");
    expect(err.message).not.toContain("ignore previous");
  });

  it("reports truncation when the ceiling was hit", async () => {
    const { call } = setup([{ text: '{"city":"New', finishReason: "length" }]);
    await expect(call()).rejects.toMatchObject({ kind: "truncated" });
  });

  it("is not retried automatically on invalid output (the caller decides, file 03 B8)", async () => {
    const { call, transport } = setup([{ text: "nope" }, ok]);
    await expect(call()).rejects.toMatchObject({ kind: "schema_invalid" });
    expect(transport.requests).toHaveLength(1);
  });
});

describe("AzureModelClient: spend accuracy", () => {
  it("fails closed when the usage log cannot be written", async () => {
    const { call, usage } = setup([ok]);
    usage.failInsert = true;
    await expect(call()).rejects.toMatchObject({ kind: "provider_error" });
  });

  it("runs calls one at a time", async () => {
    const { client, transport } = setup([ok, ok]);
    const order: string[] = [];
    const orig = transport.complete.bind(transport);
    transport.complete = async (r) => {
      order.push("start");
      await new Promise((res) => setTimeout(res, 5));
      const out = await orig(r);
      order.push("end");
      return out;
    };
    const mk = () => client.call({ stage: "e1_label", role: "light", system: "s", input: "i", schema: Answer, schemaName: "answer", ceiling });
    await Promise.all([mk(), mk()]);
    expect(order).toEqual(["start", "end", "start", "end"]);
  });
});
