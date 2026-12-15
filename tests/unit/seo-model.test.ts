import { describe, expect, it } from "vitest";
import { createModelDrafter } from "@/engines/seo/draft/model";
import { standinDraft } from "@/engines/seo/draft/standin";
import { PROMPT_VERSION } from "@/engines/seo/draft/prompt";
import type { DraftRequest, SeoDrafter } from "@/engines/seo/ports";
import { runSeoPrepare } from "@/engines/seo/run";
import { AzureModelClient } from "@/lib/ai/client";
import { FakeTransport, type FakeStep } from "@/lib/ai/fake-transport";
import { TransportError } from "@/lib/ai/types";
import { loadSeoConfig } from "@/lib/config/engine-3";
import { SpendMeter } from "@/lib/spend/meter";
import { makeHarness } from "../helpers/seo-memory";
import { MemoryUsageStore } from "../helpers/memory-usage-store";

const config = loadSeoConfig();

/** The real drafter on the real shared client, with a scripted provider: nothing leaves the machine. */
function real(steps: FakeStep[]) {
  const usage = new MemoryUsageStore();
  const transport = new FakeTransport(steps);
  const l = config.limits;
  const client = new AzureModelClient({
    transport,
    usage,
    spend: new SpendMeter({ store: usage, getCapUsd: async () => 5 }),
    siteId: "nafrok",
    deployments: { light: "luna", writer: "terra" },
    pricing: { verified: false, source: "test", light: l.pricing.primary, writer: l.pricing.escalation },
    retries: l.retries,
    minGapSeconds: 0,
    runBudget: { maxModelCalls: l.runBudget.maxModelCalls * l.retries.maxAttempts, maxCostUsd: l.runBudget.maxCostUsd },
    sleep: async () => {},
  });
  const drafter = createModelDrafter({ client, config, runUsage: (id) => usage.runUsage(id) });
  return { drafter, transport, usage };
}

/** A draft the checks accept, built from the same request the model would see. */
async function goodDraft() {
  let seen: DraftRequest | undefined;
  const spy: SeoDrafter = { id: "spy", ready: true, async draft(req) { seen = req; return { draft: standinDraft(req), meta: { models: [], tokens: { input: 0, output: 0 }, costUsd: 0 } }; } };
  const h = makeHarness({ drafter: spy });
  await runSeoPrepare(h.factory, h.step, { articleId: h.articleId, mode: "auto", runKey: "probe" }, h.config);
  return standinDraft(seen!);
}

const run = (h: ReturnType<typeof makeHarness>) => runSeoPrepare(h.factory, h.step, { articleId: h.articleId, mode: "auto", runKey: "evt1" }, h.config);

describe("real drafter", () => {
  it("asks Luna, stays inside the input ceiling and sends the opening, not the whole article", async () => {
    const t = real([{ json: await goodDraft(), inputTokens: 1289, outputTokens: 520 }]);
    const h = makeHarness({ drafter: t.drafter });
    expect((await run(h)).outcome).toBe("ready");
    expect(t.drafter.id).toBe(`model-p${PROMPT_VERSION}`);
    expect(t.transport.requests.map((r) => r.deployment)).toEqual(["luna"]);
    const sent = JSON.parse(t.transport.requests[0]!.user) as { article: { opening: string }; brief: { mainKeyword: string } };
    expect(sent.brief.mainKeyword).toBeTruthy();
    expect(t.transport.requests[0]!.user.length).toBeLessThan(String(h.source.data.revision.bodyMarkdown).length);
    expect(t.usage.rows).toMatchObject([{ stage: "e3_seo", status: "ok" }]);
    expect(h.packets[0]!.costUsd).toBeCloseTo(t.usage.rows[0]!.estimatedCostUsd, 10);
  });

  it("an unusable answer is retried and its cost is still counted; Terra is the last try", async () => {
    const good = await goodDraft();
    const t = real([{ text: "not json" }, { text: "not json" }, { json: good }]);
    const h = makeHarness({ drafter: t.drafter });
    expect((await run(h)).outcome).toBe("ready");
    expect(t.transport.requests.map((r) => r.deployment)).toEqual(["luna", "luna", "terra"]);
    expect(h.packets[0]!.costUsd).toBeCloseTo(t.usage.rows.reduce((s, r) => s + r.estimatedCostUsd, 0), 10);
  });

  it("a provider error ends the run as failed with a kind the sweeper may retry", async () => {
    const t = real([{ error: new TransportError("Azure HTTP 401: no", false, 401) }]);
    const h = makeHarness({ drafter: t.drafter });
    expect(await run(h)).toMatchObject({ outcome: "failed", kind: "provider_error" });
    expect(h.packets).toHaveLength(0);
  });

  it("a failed usage-log write is its own kind, which is never retried", async () => {
    const t = real([{ json: await goodDraft() }]);
    t.usage.failInsert = true;
    const h = makeHarness({ drafter: t.drafter });
    expect(await run(h)).toMatchObject({ outcome: "failed", kind: "usage_log" });
  });
});
