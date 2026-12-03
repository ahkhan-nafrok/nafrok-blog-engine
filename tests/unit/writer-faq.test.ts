import { describe, expect, it } from "vitest";
import { draftUnit } from "@/engines/writer/draft/create";
import { validateUnit, type UnitSpec } from "@/engines/writer/draft/validate";
import { assembleOutline, type OutlineContext } from "@/engines/writer/outline/assemble";
import { articleDraftedEvent, EVENT_ARTICLE_DRAFTED } from "@/inngest/writer-events";
import { loadWriterConfig } from "@/lib/config/engine-2";
import { Outline } from "@/schemas/writer/outline";
import { goodOutline, unit } from "../helpers/writer-builders";
import { makePacket } from "../helpers/writer-packet";

const config = loadWriterConfig();

const ctx: OutlineContext = {
  mustCoverCount: 6,
  range: { min: 1000, target: 1200, max: 1400 } as OutlineContext["range"],
  rules: config.rules.outline,
  unitTargetWords: config.limits.draft.unitTargetWords,
};

const sec = (kind: string, heading = "H") => ({ heading, purpose: "p", covers: [] as string[], kind: kind as "body", targetWords: 200 });
const raw = (kinds: string[]) => ({
  title: "A title for the article",
  summary: "A summary of the article in two sentences. It says what the reader learns.",
  sections: kinds.map((k, i) => sec(k, k === "intro" ? "" : `Heading ${i}`)),
});

describe("FAQ section: outline", () => {
  it("the schema accepts one faq section and rejects two", () => {
    const o = goodOutline();
    o.sections[4] = { ...o.sections[4]!, kind: "faq" };
    expect(Outline.safeParse(o).success).toBe(true);
    o.sections[3] = { ...o.sections[3]!, kind: "faq" };
    expect(Outline.safeParse(o).success).toBe(false);
  });

  it("keeps a faq that is already just before the closing section", () => {
    const { outline } = assembleOutline(raw(["intro", "body", "body", "faq", "cta"]), ctx);
    expect(outline.sections.map((s) => s.kind)).toEqual(["intro", "body", "body", "faq", "cta"]);
  });

  it("moves a faq from the middle to just before the closing section", () => {
    const { outline, notes } = assembleOutline(raw(["intro", "faq", "body", "body", "cta"]), ctx);
    expect(outline.sections.map((s) => s.kind)).toEqual(["intro", "body", "body", "faq", "cta"]);
    expect(notes.join(" ")).toContain("FAQ section moved");
    expect(outline.sections[3]?.heading).toBe("Heading 1");
  });

  it("keeps only the last faq when the model proposes two", () => {
    const { outline } = assembleOutline(raw(["intro", "faq", "body", "faq", "body", "cta"]), ctx);
    expect(outline.sections.filter((s) => s.kind === "faq")).toHaveLength(1);
    expect(outline.sections.at(-2)?.kind).toBe("faq");
  });

  it("turns a faq into a body section when there is no room for one (fewer than four sections)", () => {
    const { outline } = assembleOutline(raw(["intro", "faq", "cta"]), ctx);
    expect(outline.sections.map((s) => s.kind)).toEqual(["intro", "body", "cta"]);
  });

  it("never lets the model make the first or last section a faq", () => {
    const { outline } = assembleOutline(raw(["faq", "body", "body", "faq"]), ctx);
    expect(outline.sections[0]?.kind).toBe("intro");
    expect(outline.sections.at(-1)?.kind).toBe("cta");
  });
});

const para = (n: number): string => Array.from({ length: n }, (_, i) => `word${"abcdefghij"[i % 10]}`).join(" ").replace(/word/g, "plain ") + ".";
const faqSpec = (): UnitSpec => ({
  unit: 3,
  sections: [{ id: "s5", heading: "Common questions", purpose: "p", covers: [], kind: "faq", targetWords: 200, unit: 3 }],
  factCount: 0,
  brandLeft: 2,
});
const out = (markdown: string) => ({ sections: [{ id: "s5", markdown }], summary: "Answered common questions.", claimsToVerify: [], factsUsed: [] });
const faqProblems = (markdown: string): string[] =>
  validateUnit(out(markdown), faqSpec(), config.rules).problems.filter((p) => /question|H3|answer/.test(p));

describe("FAQ section: draft validation", () => {
  const good = [1, 2, 3, 4].map((n) => `### Question number ${n} about this?\n\n${para(45)}`).join("\n\n");

  it("accepts three to six H3 questions with real answers", () => {
    expect(faqProblems(good)).toEqual([]);
  });
  it("rejects fewer than three questions", () => {
    expect(faqProblems([1, 2].map((n) => `### Question ${n}?\n\n${para(45)}`).join("\n\n")).join(" ")).toContain("3 to 6 questions");
  });
  it("rejects more than six questions", () => {
    expect(faqProblems([1, 2, 3, 4, 5, 6, 7].map((n) => `### Question ${n}?\n\n${para(25)}`).join("\n\n")).join(" ")).toContain("3 to 6 questions");
  });
  it("rejects an H3 that is not a question", () => {
    const bad = good.replace("Question number 2 about this?", "Notes on number two");
    expect(faqProblems(bad).join(" ")).toContain("ending with");
  });
  it("rejects a question with a one-line answer", () => {
    const bad = good.replace(para(45), "Yes.");
    expect(faqProblems(bad).join(" ")).toContain("no real answer");
  });
  it("still rejects an H2 inside the section", () => {
    const bad = `## Extra heading\n\n${good}`;
    expect(validateUnit(out(bad), faqSpec(), config.rules).problems.join(" ")).toContain("H1 or H2");
  });
});

describe("FAQ section: what the draft call receives", () => {
  const packet = makePacket();

  async function untrustedFor(unitNo: number, faqUnit: boolean): Promise<Record<string, unknown>> {
    const o = goodOutline();
    if (faqUnit) o.sections[4] = { ...o.sections[4]!, kind: "faq" };
    const seen: Array<{ input: { untrusted: Record<string, unknown> } }> = [];
    const client = {
      async call(req: { input: { untrusted: Record<string, unknown> } }) {
        seen.push(req);
        throw Object.assign(new Error("stop here"), { name: "ModelError", kind: "provider" });
      },
    };
    const previous = Array.from({ length: unitNo - 1 }, (_, i) => unit(i + 1));
    await draftUnit({ client: client as never, config }, { packet, topicId: "top_x", outline: o, unit: unitNo, previous }).catch(() => undefined);
    return seen[0]?.input.untrusted ?? {};
  }

  it("includes relatedQuestions only in the unit that holds the faq section", async () => {
    expect(Array.isArray((await untrustedFor(3, true))["relatedQuestions"])).toBe(true);
    expect((await untrustedFor(2, true))["relatedQuestions"]).toBeUndefined();
  });
  it("leaves relatedQuestions out when the outline has no faq section", async () => {
    expect((await untrustedFor(3, false))["relatedQuestions"]).toBeUndefined();
  });
});

describe("drafted event", () => {
  it("has a per-revision id and carries ids only", () => {
    const e = articleDraftedEvent({ articleId: "art_11111111-1111-1111-1111-111111111111", revision: 2, status: "held" });
    expect(e.name).toBe(EVENT_ARTICLE_DRAFTED);
    expect(e.id).toBe("article-drafted:art_11111111-1111-1111-1111-111111111111:2");
    expect(Object.keys(e.data).sort()).toEqual(["articleId", "revision", "status"]);
  });
});
