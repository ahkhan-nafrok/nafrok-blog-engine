import { describe, expect, it } from "vitest";
import { loadEngine1Config } from "@/lib/config/engine-1";
import { normalize } from "@/tools/registry/normalize";
import { screenAndRegister } from "@/tools/registry/screen";
import type { RawCandidate } from "@/tools/registry/types";
import { MemoryTopicStore } from "../helpers/memory-topic-store";

const cfg = loadEngine1Config();
const NOW = new Date("2026-11-05T10:00:00Z");
const stop = new Set(cfg.thresholds.registry.stopwords);
const key = (s: string) => normalize(s, stop);

const cand = (keyword: string, extra: Partial<RawCandidate> = {}, kind: RawCandidate["source"]["kind"] = "seed"): RawCandidate => ({
  keyword,
  type: "evergreen",
  source: { kind, name: kind, seenAt: NOW },
  ...extra,
});

function run(store: MemoryTopicStore, candidates: RawCandidate[], runId = "run_1") {
  let n = 0;
  return screenAndRegister({
    store, siteId: "nafrok", runId, candidates,
    thresholds: { ...cfg.thresholds.registry },
    trendingExpiryDays: cfg.thresholds.pipeline.freshnessWindowDays,
    now: NOW, makeId: () => `top_${runId}_${++n}`,
  });
}
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000);

describe("screenAndRegister: registering", () => {
  it("registers new topics as candidates with provenance, and records a screening for each (R10)", async () => {
    const store = new MemoryTopicStore();
    const r = await run(store, [cand("crm for ca firms"), cand("erp for marble business")]);
    expect(r.counts).toMatchObject({ found: 2, registered: 2 });
    expect(r.registered.map((x) => x.origin)).toEqual(["new", "new"]);
    const t = store.topics.get("top_run_1_1");
    expect(t).toMatchObject({ status: "candidate", researchRunId: "run_1", timeSensitive: false });
    expect(t?.statusHistory[0]).toMatchObject({ from: null, to: "candidate", by: "system" });
    expect(t?.sources[0]).toMatchObject({ kind: "seed" });
    expect(store.screenings.size).toBe(2);
  });

  it("sets expiry for trending and the primary-source flag for regulatory topics", async () => {
    const store = new MemoryTopicStore();
    await run(store, [cand("gst e invoicing deadline", { type: "trending" }), cand("msme payment rule 45 days", { type: "regulatory" })]);
    const [a, b] = [...store.topics.values()];
    expect(a?.timeSensitive).toBe(true);
    expect(a?.expiresAt?.getTime()).toBe(NOW.getTime() + 14 * 86_400_000);
    expect(b?.needsPrimarySource).toBe(true);
  });

  it("merges the same keyword inside the batch and keeps both sources and the stronger type", async () => {
    const store = new MemoryTopicStore();
    const r = await run(store, [
      cand("erp cost india", {}, "serp_related"),
      cand("India ERP cost", { type: "customer-question" }, "serp_paa"),
    ]);
    expect(r.counts).toMatchObject({ found: 2, merged_in_batch: 1, registered: 1 });
    const t = [...store.topics.values()][0];
    expect(t?.sources.map((s) => s.kind)).toEqual(["serp_related", "serp_paa"]);
    expect(t?.type).toBe("customer-question");
  });

  it("skips keywords that normalize to nothing", async () => {
    const store = new MemoryTopicStore();
    const r = await run(store, [cand("how to"), cand("crm for ca firms")]);
    expect(r.counts).toMatchObject({ empty_key: 1, registered: 1 });
  });
});

describe("screenAndRegister: rules", () => {
  it("rejects an exact duplicate of any status (R2)", async () => {
    const store = new MemoryTopicStore();
    store.seed({ id: "top_old", normKey: key("crm for ca firms"), status: "published", at: daysAgo(200) });
    const r = await run(store, [cand("CRM for CA firms")]);
    expect(r.counts).toMatchObject({ rejected_R2: 1 });
    expect(r.registered).toHaveLength(0);
    const s = [...store.screenings.values()][0];
    expect(s).toMatchObject({ verdict: "DUPLICATE", ruleId: "R2", passed: false, matchedTopicIds: ["top_old"] });
  });

  it("rejects near duplicates inside the same batch (R7: in-flight topics count) citing the first topic", async () => {
    const store = new MemoryTopicStore();
    const r = await run(store, [cand("erp small business inventory billing"), cand("erp small business inventory billing gst")]);
    expect(r.counts).toMatchObject({ registered: 1, rejected_R4: 1 });
    const rejected = [...store.screenings.values()].find((s) => !s.passed);
    expect(rejected).toMatchObject({ verdict: "NEAR_DUPLICATE", matchedTopicIds: ["top_run_1_1"] });
  });

  it("flags cannibalization risk but still registers the topic", async () => {
    const store = new MemoryTopicStore();
    store.seed({ id: "top_w", normKey: key("erp small business inventory billing"), status: "written", at: daysAgo(10) });
    const r = await run(store, [cand("erp small business inventory software")]);
    expect(r.counts).toMatchObject({ registered: 1, cannibalization_flagged: 1 });
    expect(r.registered[0]?.verdict).toMatchObject({ verdict: "CANNIBALIZATION_RISK", matchedTopicIds: ["top_w"] });
    expect([...store.topics.values()].find((t) => t._id !== "top_w")?.verdict?.verdict).toBe("CANNIBALIZATION_RISK");
  });

  it("blocks a rejected topic inside the cooldown (R6)", async () => {
    const store = new MemoryTopicStore();
    store.seed({ id: "top_r", normKey: key("tally vs erp"), status: "rejected", at: daysAgo(89) });
    const r = await run(store, [cand("tally vs erp")]);
    expect(r.counts).toMatchObject({ rejected_R6: 1 });
    expect(store.topics.size).toBe(1);
  });

  it("revives the SAME topic after the cooldown, never creating a second document", async () => {
    const store = new MemoryTopicStore();
    store.seed({ id: "top_r", normKey: key("tally vs erp"), status: "rejected", at: daysAgo(91) });
    const r = await run(store, [cand("tally vs erp", {}, "serp_related")]);
    expect(r.counts).toMatchObject({ resurfaced: 1 });
    expect(r.registered[0]).toMatchObject({ topicId: "top_r", origin: "revived" });
    expect(store.topics.size).toBe(1);
    const t = store.topics.get("top_r");
    expect(t).toMatchObject({ status: "candidate", researchRunId: "run_1" });
    expect(t?.statusHistory.map((h) => h.to)).toEqual(["rejected", "candidate"]);
    expect(t?.sources.map((s) => s.kind)).toEqual(["seed", "serp_related"]);
  });

  it("revives an expired topic (the janitor path)", async () => {
    const store = new MemoryTopicStore();
    store.seed({ id: "top_e", normKey: key("crm for ca firms"), status: "expired", at: daysAgo(1) });
    const r = await run(store, [cand("crm for ca firms")]);
    expect(r.registered[0]).toMatchObject({ topicId: "top_e", origin: "revived" });
  });

  it("labels a label_failed topic again instead of rejecting it as a duplicate", async () => {
    const store = new MemoryTopicStore();
    store.seed({ id: "top_lf", normKey: key("crm for ca firms"), status: "label_failed", at: daysAgo(7) });
    const r = await run(store, [cand("crm for ca firms")], "run_2");
    expect(r.counts).toMatchObject({ label_retry: 1 });
    expect(r.registered[0]).toMatchObject({ topicId: "top_lf", origin: "label_retry" });
    expect(store.topics.size).toBe(1);
  });
});

describe("screenAndRegister: idempotency", () => {
  it("running the same run twice creates no duplicates and returns the same topics", async () => {
    const store = new MemoryTopicStore();
    const input = [cand("crm for ca firms"), cand("erp for marble business"), cand("how to")];
    const first = await run(store, input);
    const second = await run(store, input);
    expect(store.topics.size).toBe(2);
    expect(store.screenings.size).toBe(2);
    expect(second.counts).toMatchObject({ already_registered: 2 });
    expect(second.registered.map((x) => x.topicId)).toEqual(first.registered.map((x) => x.topicId));
    expect(second.registered.every((x) => x.origin === "already_registered")).toBe(true);
  });

  it("a different run still treats those topics as duplicates (R7)", async () => {
    const store = new MemoryTopicStore();
    await run(store, [cand("crm for ca firms")], "run_1");
    const r = await run(store, [cand("crm for ca firms")], "run_2");
    expect(r.counts).toMatchObject({ rejected_R2: 1 });
    expect(store.topics.size).toBe(1);
  });

  it("an insert race (unique index says exists) is recorded as a duplicate, not an error", async () => {
    const store = new MemoryTopicStore();
    store.forceExists = true;
    const r = await run(store, [cand("crm for ca firms")]);
    expect(r.counts).toMatchObject({ insert_conflict: 1 });
    expect(r.registered).toHaveLength(0);
    expect([...store.screenings.values()][0]).toMatchObject({ verdict: "DUPLICATE", passed: false });
  });
});
