import { describe, expect, it } from "vitest";
import { loadWriterConfig } from "@/lib/config/engine-2";
import { buildWriterClientDeps } from "@/lib/writer-model";
import { AzureModelClient } from "@/lib/ai/client";
import { FakeTransport, type FakeStep } from "@/lib/ai/fake-transport";
import { TransportError } from "@/lib/ai/types";
import { SpendMeter } from "@/lib/spend/meter";
import { MemoryUsageStore } from "../helpers/memory-usage-store";
import { loadPacketFixture } from "../helpers/packet-fixture";
import { assembleOutline, type OutlineContext } from "@/engines/writer/outline/assemble";
import { draftUnit, DraftInvalidError, DraftOrderError } from "@/engines/writer/draft/create";
import { assembleDraft } from "@/engines/writer/draft/assemble";
import { validateUnit, type UnitSpec } from "@/engines/writer/draft/validate";
import { buildDraftSystem, CTA_TOKEN } from "@/engines/writer/prompts/draft.v1";
import { countBrandMentions, countWords, tailWords } from "@/engines/writer/text";
import { wordRange } from "@/engines/writer/length";
import { unitsOf, type Outline } from "@/schemas/writer/outline";
import type { DraftUnitDoc } from "@/schemas/writer/article";
import type { DraftOutput } from "@/engines/writer/draft/schema";

const config = loadWriterConfig();
const packet = loadPacketFixture("sales-pipeline-template");
const range = wordRange(config.rules, packet.searchIntent, "auto");
const ctx: OutlineContext = { mustCoverCount: packet.mustCover.length, range, rules: config.rules.outline, unitTargetWords: config.limits.draft.unitTargetWords };
const sec = (heading: string, covers: string[], targetWords: number, kind: "intro" | "body" | "cta" = "body") => ({ heading, purpose: "Help the reader decide.", covers, kind, targetWords });
const outline: Outline = assembleOutline(
  {
    title: "How to adapt a sales pipeline template for your CRM",
    summary: "You will learn how to adapt a template to your team's process. It covers stages, fields and rollout.",
    sections: [
      sec("", ["m1"], 120, "intro"),
      sec("Map your stages first", ["m2"], 200),
      sec("Choose the fields that matter", ["m3", "m4"], 200),
      sec("Set the rules for moving deals", ["m5"], 200),
      sec("Roll it out to the team", ["m6"], 200),
      sec("Get help fitting it to your team", [], 100, "cta"),
    ],
  },
  ctx,
).outline;
const units = unitsOf(outline);

const words = (n: number) => Array.from({ length: n }, (_, i) => `term${i % 7}`).join(" ");
/** A model answer for a unit: every section at exactly its target, the CTA token in the closing section. */
function answer(unit: number, over: Partial<DraftOutput> = {}): DraftOutput {
  const u = units.find((x) => x.unit === unit)!;
  return {
    sections: u.sections.map((s) => ({ id: s.id, markdown: s.kind === "cta" ? `${words(s.targetWords - 8)} talk to NAFROK about ${CTA_TOKEN} today.` : words(s.targetWords) })),
    summary: `Unit ${unit} done.`,
    claimsToVerify: [],
    factsUsed: ["f1"],
    ...over,
  };
}

function setup(steps: FakeStep[]) {
  const transport = new FakeTransport(steps);
  const usage = new MemoryUsageStore();
  const spend = new SpendMeter({ store: usage, getCapUsd: async () => 5 });
  const client = new AzureModelClient({ ...buildWriterClientDeps({ config, transport, usage, spend, writerDeployment: "gpt-6.1-terra" }), sleep: async () => {}, random: () => 0.5 });
  const run = (unit: number, previous: DraftUnitDoc[] = [], extra: Partial<Parameters<typeof draftUnit>[1]> = {}) =>
    draftUnit({ client, config }, { packet, topicId: "top_1", outline, unit, previous, ...extra });
  return { transport, usage, run };
}

describe("text helpers", () => {
  it("counts brand mentions in text, not in links", () => {
    expect(countBrandMentions("NAFROK helps. Talk to nafrok. [CRM](https://nafrok.com/services/crm)")).toBe(2);
    expect(countBrandMentions("no brand here")).toBe(0);
  });
  it("tailWords", () => {
    expect(tailWords("a b c d e", 3)).toBe("c d e");
    expect(tailWords("a b", 5)).toBe("a b");
    expect(tailWords("a b", 0)).toBe("");
  });
});

describe("draftUnit", () => {
  it("writes unit 1 in one call: headings added by code, intro has none, counts add up", async () => {
    const { run, transport, usage } = setup([{ json: answer(1), inputTokens: 5000, outputTokens: 1200 }]);
    const r = await run(1);
    expect(r.attempts).toBe(1);
    expect(r.doc.markdown.startsWith("term0")).toBe(true);
    expect(r.doc.markdown).toContain("## Map your stages first");
    expect(r.doc.markdown).toContain("## Choose the fields that matter");
    expect(r.doc.factsUsed).toEqual([1]);
    expect(r.doc.inputTokens).toBe(5000);
    expect(usage.rows[0]).toMatchObject({ stage: "e2_draft", runId: "article-top_1" });
    expect(transport.requests[0]?.reasoningEffort).toBe("low");
    const sent = JSON.parse(transport.requests[0]?.user ?? "{}");
    expect(sent.continuity).toBeUndefined();
    expect(sent.trusted.sections.map((s: { id: string }) => s.id)).toEqual(["s1", "s2", "s3"]);
    // only this unit's scope items go in
    expect(sent.untrusted.mustCover.map((m: { id: string }) => m.id)).toEqual(["m1", "m2", "m3", "m4"]);
    expect(JSON.stringify(sent)).not.toMatch(/https?:\/\/nafrok/);
  });

  it("unit 2 gets continuity, the closing section's link is built by code", async () => {
    const one = setup([{ json: answer(1) }]);
    const u1 = (await one.run(1)).doc;
    const { run, transport } = setup([{ json: answer(2) }]);
    const r = await run(2, [u1]);
    expect(r.doc.markdown).toContain("[CRM pipelines](https://nafrok.com/services/crm-pipelines)");
    expect(r.doc.markdown).not.toContain(CTA_TOKEN);
    const sent = JSON.parse(transport.requests[0]?.user ?? "{}");
    expect(sent.continuity.earlierSummaries).toEqual([{ unit: 1, summary: "Unit 1 done." }]);
    expect(sent.continuity.lastWords.split(" ").length).toBeLessThanOrEqual(config.limits.draft.continuityTailWords);
    expect(sent.trusted.articleSoFar.planned).toBeGreaterThan(0);
    expect(sent.untrusted.suggestedCtaSentence).toContain("Talk to NAFROK");
  });

  it("redoes once with the problem list, then succeeds; usage covers both calls", async () => {
    const bad = answer(1);
    bad.sections[1] = { id: "s2", markdown: "too short" };
    const { run, transport } = setup([{ json: bad, inputTokens: 1000, outputTokens: 100 }, { json: answer(1), inputTokens: 1000, outputTokens: 100 }]);
    const r = await run(1);
    expect(r.attempts).toBe(2);
    expect(r.doc.inputTokens).toBe(2000);
    expect(JSON.parse(transport.requests[1]?.user ?? "{}").trusted.previousProblems.join(" ")).toContain("s2");
  });

  it("gives up after the one redo", async () => {
    const bad = answer(1);
    bad.sections[1] = { id: "s2", markdown: "too short" };
    const { run, transport } = setup([{ json: bad }, { json: bad }]);
    await expect(run(1)).rejects.toBeInstanceOf(DraftInvalidError);
    expect(transport.remaining).toBe(0);
  });

  it("a cut-off answer is redone once asking for a tighter version", async () => {
    const { run, transport } = setup([{ text: '{"sections":[{"id":"s1","markdown":"abc', finishReason: "length", outputTokens: 6000 }, { json: answer(1) }]);
    const r = await run(1);
    expect(r.attempts).toBe(2);
    expect(JSON.parse(transport.requests[1]?.user ?? "{}").trusted.beShorter).toBe(true);
  });

  it("a second cut-off propagates the model error", async () => {
    const cut = { text: '{"sections":[', finishReason: "length" };
    const { run } = setup([cut, cut]);
    await expect(run(1)).rejects.toMatchObject({ name: "ModelError", kind: "truncated" });
  });

  it("provider failures propagate untouched (the workflow classifies them)", async () => {
    const { run } = setup([{ error: new TransportError("boom", false, 500) }]);
    await expect(run(1)).rejects.toMatchObject({ name: "ModelError", kind: "provider_error" });
  });

  it("refuses out-of-order or unknown units without calling the model", async () => {
    const { run, transport } = setup([]);
    await expect(run(2, [])).rejects.toBeInstanceOf(DraftOrderError);
    await expect(run(9, [])).rejects.toBeInstanceOf(DraftOrderError);
    expect(transport.requests).toHaveLength(0);
  });

  it("counts brand mentions already used, so later units get a smaller allowance", async () => {
    const used: DraftUnitDoc = { unit: 1, markdown: "NAFROK did this. NAFROK did that.", summary: "s", claimsToVerify: [], factsUsed: [], inputTokens: 0, outputTokens: 0, costUsd: 0 };
    const { run, transport } = setup([{ json: answer(2) }]);
    await run(2, [used]);
    expect(JSON.parse(transport.requests[0]?.user ?? "{}").trusted.brandMentionsLeft).toBe(0);
  });
});

describe("validateUnit", () => {
  const u2 = units.find((u) => u.unit === 2)!;
  const spec: UnitSpec = { unit: 2, sections: u2.sections, factCount: 3, brandLeft: 2, cta: { serviceName: "CRM pipelines", url: "https://nafrok.com/services/crm-pipelines" } };
  const check = (o: DraftOutput, s: UnitSpec = spec) => validateUnit(o, s, config.rules);

  it("accepts a good unit", () => expect(check(answer(2)).problems).toEqual([]));
  it("rejects wrong ids, order and missing sections", () => {
    const o = answer(2);
    o.sections.reverse();
    expect(check(o).problems.join(" ")).toContain("exactly these section ids");
  });
  it("rejects URLs and markdown links", () => {
    const o = answer(2);
    o.sections[0] = { id: o.sections[0]!.id, markdown: `${words(150)} see https://example.com now` };
    expect(check(o).problems.join(" ")).toContain("URL");
    o.sections[0] = { id: o.sections[0]!.id, markdown: `${words(150)} [here](/x)` };
    expect(check(o).problems.join(" ")).toContain("URL");
  });
  it("rejects H2 headings in a body but repairs a repeated heading line", () => {
    const o = answer(2);
    o.sections[0] = { id: o.sections[0]!.id, markdown: `## ${u2.sections[0]!.heading}\n\n${words(u2.sections[0]!.targetWords)}` };
    const r = check(o);
    expect(r.problems).toEqual([]);
    expect(r.notes.join(" ")).toContain("repeated heading");
    o.sections[0] = { id: o.sections[0]!.id, markdown: `${words(100)}\n\n## Another heading\n\n${words(60)}` };
    expect(check(o).problems.join(" ")).toContain("H2");
  });
  it("requires the CTA token exactly once, only in the closing section", () => {
    const o = answer(2);
    const last = o.sections.length - 1;
    o.sections[last] = { id: o.sections[last]!.id, markdown: words(95) };
    expect(check(o).problems.join(" ")).toContain("exactly once");
    const p = answer(2);
    p.sections[0] = { id: p.sections[0]!.id, markdown: `${words(u2.sections[0]!.targetWords)} ${CTA_TOKEN}` };
    expect(check(p).problems.join(" ")).toContain("only in the closing section");
  });
  it("flags banned phrases", () => {
    const o = answer(2);
    o.sections[0] = { id: o.sections[0]!.id, markdown: `${words(u2.sections[0]!.targetWords - 3)} guaranteed results ${config.rules.bannedPhrases[0]}` };
    expect(check(o).problems.join(" ")).toContain("remove these phrases");
  });
  it("limits brand mentions (closing section gets one extra)", () => {
    const o = answer(2);
    const tight = { ...spec, brandLeft: 0 };
    expect(check(o, tight).problems).toEqual([]); // the one in the CTA sentence is the extra one
    o.sections[0] = { id: o.sections[0]!.id, markdown: `${words(u2.sections[0]!.targetWords - 2)} NAFROK says` };
    expect(check(o, tight).problems.join(" ")).toContain("NAFROK is mentioned");
  });
  it("verify markers must match claims one to one", () => {
    const o = answer(2);
    o.claimsToVerify = ["a claim"];
    expect(check(o).problems.join(" ")).toContain("[VERIFY] markers");
    o.sections[0] = { id: o.sections[0]!.id, markdown: `${words(u2.sections[0]!.targetWords - 2)} fact [VERIFY]` };
    expect(check(o).problems).toEqual([]);
  });
  it("ignores unknown fact ids with a note", () => {
    const o = answer(2, { factsUsed: ["f1", "f9", "zzz"] });
    const r = check(o);
    expect(r.factsUsed).toEqual([1]);
    expect(r.notes.join(" ")).toContain("unknown fact id");
  });
});

describe("assembleDraft and prompt", () => {
  const doc = (unit: number, markdown: string): DraftUnitDoc => ({ unit, markdown, summary: "s", claimsToVerify: unit === 1 ? ["x"] : [], factsUsed: [unit], inputTokens: 10, outputTokens: 5, costUsd: 0.01 });
  it("joins units in order and sums usage", () => {
    const a = assembleDraft(outline, [doc(2, "B body"), doc(1, "A body")]);
    expect(a.markdown).toBe("A body\n\nB body");
    expect(a.factsUsed).toEqual([1, 2]);
    expect(a.costUsd).toBeCloseTo(0.02);
    expect(a.words).toBe(countWords("A body\n\nB body"));
  });
  it("refuses a partial or duplicated draft", () => {
    expect(() => assembleDraft(outline, [doc(1, "A")])).toThrow(/need units/);
    expect(() => assembleDraft(outline, [doc(1, "A"), doc(1, "A")])).toThrow();
  });
  it("draft system prompt is byte-stable and carries the samples", () => {
    expect(buildDraftSystem(config.pack)).toBe(buildDraftSystem(config.pack));
    expect(buildDraftSystem(config.pack)).toContain("SAMPLE placeholder-register");
    expect(buildDraftSystem(config.pack)).not.toMatch(/https?:\/\//);
  });
});
