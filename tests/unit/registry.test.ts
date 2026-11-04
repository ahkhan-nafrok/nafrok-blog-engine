import { describe, expect, it } from "vitest";
import { normalize } from "@/tools/registry/normalize";
import { checkCandidate, type ExistingTopic } from "@/tools/registry/check";

const SW = new Set(["for", "a", "the"]);
const n = (s: string) => normalize(s, SW);
const T = { nearDuplicateMin: 0.8, cannibalizationMin: 0.6, rejectedCooldownDays: 90, deferredResurfaceDays: 30 };
const NOW = new Date("2026-11-03T00:00:00Z");
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000);

const topic = (kw: string, o: Partial<ExistingTopic> = {}): ExistingTopic => ({
  _id: "t1", normKey: n(kw), status: "published", statusHistory: [], updatedAt: daysAgo(1), ...o,
});
const run = (kw: string, existing: ExistingTopic[], extra = {}) =>
  checkCandidate({ normKey: n(kw), ...extra }, existing, T, NOW);

describe("normalize", () => {
  it("ignores order, plurals and stopwords", () => {
    expect(n("ERP software for small businesses")).toBe(n("small business erp software"));
  });
});

describe("registry", () => {
  it("exact duplicate, including in-flight status", () => {
    const r = run("crm pipeline stages", [topic("crm pipeline stages", { status: "queued" })]);
    expect(r).toMatchObject({ verdict: "DUPLICATE", ruleId: "R2", matchedTopicIds: ["t1"] });
  });
  it("0.80 is NEAR_DUPLICATE", () => {
    const r = run("alpha beta gamma delta", [topic("alpha beta gamma delta epsilon")]);
    expect(r).toMatchObject({ verdict: "NEAR_DUPLICATE", ruleId: "R4", similarity: 0.8 });
  });
  it("just under 0.80 is CANNIBALIZATION_RISK", () => {
    const r = run("alpha beta gamma delta epsilon zeta eta theta", [
      topic("alpha beta gamma delta epsilon zeta eta iota"),
    ]);
    expect(r.verdict).toBe("CANNIBALIZATION_RISK");
  });
  it("same cluster and intent as a published article", () => {
    const r = run("unrelated words", [topic("other things", { clusterKey: "erp", intent: "commercial" })],
      { clusterKey: "erp", intent: "commercial" });
    expect(r.verdict).toBe("CANNIBALIZATION_RISK");
  });
  it("rejected: cooldown inside 90 days, RESURFACE after", () => {
    const rej = (d: number) => topic("erp retail", { status: "rejected", updatedAt: daysAgo(d) });
    expect(run("erp retail", [rej(10)]).verdict).toBe("COOLDOWN");
    expect(run("erp retail", [rej(100)]).verdict).toBe("RESURFACE");
  });
  it("deferred: cooldown inside 30 days, RESURFACE after", () => {
    const def = (d: number) => topic("crm clinic", { status: "deferred", updatedAt: daysAgo(d) });
    expect(run("crm clinic", [def(5)]).verdict).toBe("COOLDOWN");
    expect(run("crm clinic", [def(45)]).verdict).toBe("RESURFACE");
  });
  it("expired exact match resurfaces immediately", () => {
    expect(run("gst update", [topic("gst update", { status: "expired" })]).verdict).toBe("RESURFACE");
  });
  it("unrelated topic is OK", () => {
    expect(run("gst invoicing", [topic("erp software")])).toMatchObject({ verdict: "OK", ruleId: "NONE", similarity: null });
  });
  it("empty key throws", () => {
    expect(() => run("the for a", [])).toThrow("EMPTY_NORM_KEY");
  });
});