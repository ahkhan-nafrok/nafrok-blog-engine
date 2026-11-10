import { describe, expect, it } from "vitest";
import type { TopicDoc, TopicReviewDoc } from "@/schemas";
import {
  CSV_COLUMNS,
  MIN_JUDGED,
  buildCsv,
  buildReport,
  buildReviewSet,
  fnv1a,
  formatReport,
  mergeReview,
  parseCsv,
  parseReviewCsv,
  reviewId,
  wilson95,
  type ReviewInput,
} from "@/engines/research/review";
import { MemoryReviewStore } from "../helpers/memory-review-store";

const NOW = new Date("2026-11-11T10:00:00Z");
const LATER = new Date("2026-11-12T10:00:00Z");
const CV = { seeds: 1, limits: 6 };

function topic(id: string, o: Partial<TopicDoc> = {}): TopicDoc {
  return {
    _id: id,
    siteId: "nafrok",
    displayKeyword: `keyword ${id}`,
    normKey: `keyword ${id}`,
    type: "evergreen",
    intent: "commercial",
    sources: [{ kind: "seed", name: "seeds.json", seedPhrase: `seed ${id}`, priority: 3, seenAt: NOW }],
    evidence: [],
    relevance: 5,
    competitionProxy: { value: 0.8, method: "m", heavyDomainCount: 1 },
    score: 70,
    scoreBreakdown: [],
    scoreReasons: [],
    status: "candidate",
    statusHistory: [],
    timeSensitive: false,
    needsPrimarySource: false,
    researchRunId: "run_1",
    createdAt: NOW,
    updatedAt: NOW,
    ...o,
  };
}

function input(topicId: string, o: Partial<ReviewInput> = {}): ReviewInput {
  return {
    topicId,
    runId: "run_1",
    runKey: "weekly-test",
    reviewer: "owner",
    verdict: "relevant",
    stratum: "shortlist",
    snapshot: { displayKeyword: `keyword ${topicId}`, relevance: 5, measured: true, cluster: "c", sourceKinds: ["seed"], topicStatus: "shortlisted", configVersions: CV },
    ...o,
  };
}

describe("buildReviewSet", () => {
  const topics = [
    topic("s1", { status: "shortlisted", score: 80 }),
    topic("s2", { status: "shortlisted", score: 90 }),
    ...Array.from({ length: 12 }, (_, i) => topic(`low${i}`, { relevance: 2 })),
    ...Array.from({ length: 12 }, (_, i) => topic(`miss${i}`)),
    topic("nav", { intent: "navigational" }), // not shortlistable: never in the missed-cut sample
    topic("unmeasured"), // shortlistable but unmeasured: not in the missed-cut sample
  ].map((t) => (t._id === "unmeasured" ? { ...t, competitionProxy: undefined } : t));

  it("returns the whole shortlist (best score first) and fixed-size samples", () => {
    const items = buildReviewSet(topics, "weekly-test", CV);
    expect(items.filter((i) => i.stratum === "shortlist").map((i) => i.topicId)).toEqual(["s2", "s1"]);
    expect(items.filter((i) => i.stratum === "low_relevance_sample")).toHaveLength(5);
    expect(items.filter((i) => i.stratum === "missed_cut_sample")).toHaveLength(5);
    const missed = items.filter((i) => i.stratum === "missed_cut_sample").map((i) => i.topicId);
    expect(missed.every((id) => id.startsWith("miss"))).toBe(true);
  });

  it("is deterministic per run key and differs between run keys", () => {
    const a = buildReviewSet(topics, "k1", CV).map((i) => i.topicId);
    expect(buildReviewSet(topics, "k1", CV).map((i) => i.topicId)).toEqual(a);
    expect(buildReviewSet(topics, "k2", CV).map((i) => i.topicId)).not.toEqual(a);
    expect(fnv1a("abc")).toBe(fnv1a("abc"));
  });

  it("respects sample sizes of 0 and small pools", () => {
    expect(buildReviewSet(topics, "k", CV, { lowRelevance: 0, missedCut: 0 })).toHaveLength(2);
    expect(buildReviewSet([topic("only", { relevance: 1 })], "k", CV).map((i) => i.stratum)).toEqual(["low_relevance_sample"]);
  });

  it("is blind: no relevance or score reaches the item fields a reviewer sees", () => {
    const [it0] = buildReviewSet([topic("s1", { status: "shortlisted" })], "k", CV);
    expect(Object.keys(it0 as object)).not.toContain("score");
    const csv = buildCsv(buildReviewSet([topic("s1", { status: "shortlisted" })], "k", CV));
    expect(csv.split("\r\n")[0]).toBe(CSV_COLUMNS.join(","));
    expect(csv).not.toMatch(/relevance|score/i);
  });
});

describe("csv", () => {
  it("round-trips quotes, commas and newlines, with CRLF and a BOM", () => {
    const rows = parseCsv("﻿a,b\r\n\"x, \"\"y\"\"\",\"line1\nline2\"\r\n\r\n");
    expect(rows).toEqual([["a", "b"], ['x, "y"', "line1\nline2"]]);
  });

  it("rejects an unterminated quote", () => {
    expect(() => parseCsv('a,"b')).toThrow(/quoted/);
  });

  it("neutralises spreadsheet formulas coming from the web", () => {
    const [it0] = buildReviewSet([topic("f1", { status: "shortlisted", displayKeyword: '=HYPERLINK("http://x")' })], "k", CV);
    const csv = buildCsv([it0 as NonNullable<typeof it0>]);
    expect(csv).toContain("\"'=HYPERLINK(");
    expect(csv).not.toMatch(/,=HYPERLINK/);
  });

  const header = "topic_id,sample,keyword,angle,intent,top_domains,verdict,reason,note";
  const file = (...lines: string[]) => [header, ...lines].join("\r\n");

  it("parses verdict synonyms, skips blank verdicts and reports bad rows with line numbers", () => {
    const out = parseReviewCsv(
      file(
        "top_aaa,shortlist,k1,,,,YES,,",
        "top_bbb,shortlist,k2,,,,no,Too Generic,too broad",
        "top_ccc,shortlist,k3,,,,,,",
        "top_ddd,shortlist,k4,,,,maybe,,",
        "top_eee,shortlist,k5,,,,banana,,",
        "top_fff,shortlist,k6,,,,yes,off_topic,",
        "top_ggg,bogus,k7,,,,yes,,",
        "top_aaa,shortlist,k1,,,,no,,",
        `top_hhh,shortlist,k8,,,,no,other,${"x".repeat(501)}`,
        "bad id!,shortlist,k9,,,,yes,,",
      ),
    );
    expect(out.fileError).toBeNull();
    expect(out.rows.map((r) => [r.topicId, r.verdict, r.reason])).toEqual([
      ["top_aaa", "relevant", undefined],
      ["top_bbb", "not_relevant", "too_generic"],
      ["top_ddd", "unsure", undefined],
    ]);
    expect(out.blank).toBe(1);
    expect(out.errors.map((e) => e.line)).toEqual([6, 7, 8, 9, 10, 11]);
  });

  it("rejects a file with a missing required column or no data", () => {
    expect(parseReviewCsv("topic_id,keyword\r\nx,y").fileError).toMatch(/Missing column/);
    expect(parseReviewCsv("").fileError).toMatch(/empty/);
  });

  it("export then import round-trips an earlier judgement as a prefill", () => {
    const items = buildReviewSet([topic("t1", { status: "shortlisted" })], "k", CV);
    const csv = buildCsv(items, new Map([["t1", { verdict: "not_relevant" as const, reason: "off_topic", note: 'says "no", twice' }]]));
    const parsed = parseReviewCsv(csv);
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows[0]).toMatchObject({ topicId: "t1", verdict: "not_relevant", reason: "off_topic", note: 'says "no", twice', stratum: "shortlist" });
  });
});

describe("mergeReview and the store", () => {
  it("is idempotent, appends history on a real change and keeps the original snapshot", async () => {
    const store = new MemoryReviewStore();
    expect(await store.upsertReviews([input("t1"), input("t2")], NOW)).toEqual({ inserted: 2, changed: 0, unchanged: 0 });
    expect(await store.upsertReviews([input("t1"), input("t2")], LATER)).toEqual({ inserted: 0, changed: 0, unchanged: 2 });
    const changed = input("t1", { verdict: "not_relevant", reason: "too_generic", snapshot: { ...input("t1").snapshot, score: 99 } });
    expect(await store.upsertReviews([changed], LATER)).toEqual({ inserted: 0, changed: 1, unchanged: 0 });
    const doc = store.docs.get(reviewId("t1", "owner")) as TopicReviewDoc;
    expect(doc).toMatchObject({ verdict: "not_relevant", reason: "too_generic", reviewedAt: NOW, updatedAt: LATER });
    expect(doc.changes).toEqual([{ verdict: "relevant", at: NOW }]);
    expect(doc.snapshot.score).toBeUndefined(); // original snapshot kept
    // going back to relevant clears the reason and records the second step
    await store.upsertReviews([input("t1")], new Date("2026-11-13T00:00:00Z"));
    const back = store.docs.get(reviewId("t1", "owner")) as TopicReviewDoc;
    expect(back.reason).toBeUndefined();
    expect(back.changes.map((c) => c.verdict)).toEqual(["relevant", "not_relevant"]);
  });

  it("keeps reviewers apart and takes the last judgement when a topic repeats in one call", async () => {
    const store = new MemoryReviewStore();
    await store.upsertReviews([input("t1"), input("t1", { verdict: "unsure" }), input("t1", { reviewer: "partner", verdict: "not_relevant" })], NOW);
    expect(store.docs.size).toBe(2);
    expect((store.docs.get(reviewId("t1", "owner")) as TopicReviewDoc).verdict).toBe("unsure");
    expect(await store.listReviews({ runId: "run_1" })).toHaveLength(2);
    expect(await store.listReviews({ runId: "other" })).toHaveLength(0);
  });

  it("mergeReview inserts with no empty reason or note fields", () => {
    const { doc } = mergeReview(null, input("t9"), "nafrok", NOW);
    expect("reason" in doc).toBe(false);
    expect("note" in doc).toBe(false);
  });
});

describe("report", () => {
  const rev = (id: string, verdict: TopicReviewDoc["verdict"], o: Partial<ReviewInput> = {}): TopicReviewDoc =>
    mergeReview(null, input(id, { verdict, ...o }), "nafrok", NOW).doc;

  it("says NOT ENOUGH DATA below the minimum, even when every row is relevant", () => {
    const r = buildReport([rev("a", "relevant"), rev("b", "relevant")]);
    expect(r.shortlist.verdict).toBe("not_enough_data");
    expect(formatReport(r)).toMatch(/NOT ENOUGH DATA/);
    expect(MIN_JUDGED).toBe(8);
  });

  it("computes precision, excludes unsure, and judges against the 70% target", () => {
    const rows = [
      ...Array.from({ length: 6 }, (_, i) => rev(`y${i}`, "relevant")),
      rev("n1", "not_relevant", { reason: "too_generic" }),
      rev("n2", "not_relevant", { reason: "too_generic" }),
      rev("u1", "unsure"),
    ];
    const r = buildReport(rows);
    expect(r.shortlist).toMatchObject({ judged: 8, relevant: 6, notRelevant: 2, unsure: 1, precision: 0.75, verdict: "meets_target" });
    expect(r.shortlist.ci95?.[0]).toBeLessThan(0.7); // honest: 6 of 8 is not proof
    expect(r.notRelevantReasons).toEqual({ too_generic: 2 });
    expect(formatReport(r)).toMatch(/MEETS the target/);
    const below = buildReport([...rows.slice(0, 5), rev("n3", "not_relevant"), rev("n4", "not_relevant"), rev("n5", "not_relevant")]);
    expect(below.shortlist.verdict).toBe("below_target");
    expect(formatReport(below)).toMatch(/BELOW the target/);
  });

  it("keeps the samples out of the shortlist metric and reports them separately", () => {
    const r = buildReport([
      rev("a", "relevant"),
      rev("l1", "relevant", { stratum: "low_relevance_sample" }),
      rev("l2", "not_relevant", { stratum: "low_relevance_sample" }),
      rev("m1", "relevant", { stratum: "missed_cut_sample" }),
    ]);
    expect(r.shortlist.judged).toBe(1);
    expect(r.lowRelevanceSample).toMatchObject({ judged: 2, relevant: 1, precision: 0.5 });
    expect(r.missedCutSample).toMatchObject({ judged: 1, relevant: 1 });
  });

  it("breaks the shortlist down by model rating and source type", () => {
    const r = buildReport([
      rev("a", "relevant"),
      rev("b", "not_relevant", { snapshot: { ...input("b").snapshot, relevance: 3, sourceKinds: ["serp_related", "seed"] } }),
    ]);
    expect(r.byModelRelevance["5"]?.relevant).toBe(1);
    expect(r.byModelRelevance["3"]?.notRelevant).toBe(1);
    expect(r.bySourceKind["seed"]?.judged).toBe(2);
    expect(r.bySourceKind["serp_related"]?.judged).toBe(1);
  });

  it("wilson interval is sane", () => {
    expect(wilson95(0, 0)).toBeNull();
    const [lo, hi] = wilson95(6, 8) as [number, number];
    expect(lo).toBeGreaterThan(0.4);
    expect(hi).toBeLessThan(0.95);
    expect(wilson95(8, 8)?.[1]).toBe(1);
  });
});
