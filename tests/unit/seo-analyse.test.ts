import { describe, expect, it } from "vitest";
import { analyseArticle } from "@/engines/seo/analyse/analyse";
import { loadSeoInput } from "@/engines/seo/gate";
import { loadSeoConfig } from "@/lib/config/engine-3";
import { memorySource } from "../helpers/seo-fixture";

const NOW = new Date("2026-12-06T00:00:00Z");
const config = loadSeoConfig();

async function input() {
  const s = memorySource();
  const r = await loadSeoInput(s, { articleId: s.data.article._id });
  if (!r.ok) throw new Error(r.reason);
  return r.input;
}

describe("Engine 3 analysis of the first real article", () => {
  it("reproduces the findings of design v3, section 10.1", async () => {
    const a = analyseArticle(await input(), config, { now: NOW });
    expect(a.primary.exact).toEqual({ title: true, summary: false, intro: true, heading: false, bodyCount: 1 });
    expect(a.structure.headings.filter((h) => h.level === 2)).toHaveLength(7);
    expect(a.secondary.every((x) => x.exact.bodyCount === 0)).toBe(true);
    expect(a.faq).toEqual([]);
    expect(a.answerFirst).toBe(true);
    const ids = a.reports.map((r) => r.id);
    expect(ids).toEqual(expect.arrayContaining(["keyword_heading", "asset_missing", "faq_absent", "insight_missing", "sources_few"]));
    expect(ids).not.toContain("keyword_title");
    expect(ids).not.toContain("keyword_stuffing");
  });

  it("grades the four reader questions", async () => {
    const a = analyseArticle(await input(), config, { now: NOW });
    const by = Object.fromEntries(a.questions.map((q) => [q.question, q.coverage]));
    expect(by["What is a sales pipeline?"]).toBe("mentioned");
    expect(by["What are the 5 stages of a sales pipeline?"]).toBe("missing");
  });

  it("suggests related pages, never the one already linked, all placeholders", async () => {
    const a = analyseArticle(await input(), config, { now: NOW });
    expect(a.relatedLinks.map((l) => l.id)).toContain("crm-tools");
    expect(a.relatedLinks.map((l) => l.id)).not.toContain("crm-pipelines");
    expect(a.relatedLinks.length).toBeLessThanOrEqual(3);
    expect(a.relatedLinks.every((l) => l.status === "placeholder")).toBe(true);
  });

  it("is repeatable and changes nothing it was given", async () => {
    const i = await input();
    const before = structuredClone(i);
    expect(analyseArticle(i, config, { now: NOW })).toEqual(analyseArticle(i, config, { now: NOW }));
    expect(i).toEqual(before);
  });

  it("flags overlap with another post, but not with itself", async () => {
    const i = await input();
    const others = [
      { articleId: i.article._id, primaryKeyword: "Sales pipeline template" },
      { articleId: "art_other", primaryKeyword: "sales pipeline templates" },
    ];
    expect(analyseArticle(i, config, { now: NOW, others }).reports.filter((r) => r.id === "keyword_overlap")).toHaveLength(1);
  });

  it("sets the review date from freshness and flags an expired brief", async () => {
    const i = await input();
    expect(analyseArticle(i, config, { now: NOW }).reviewBy.toISOString().slice(0, 10)).toBe("2027-12-06");
    const expired = { ...i, packet: { ...i.packet, timeSensitive: true, expiresAt: new Date("2026-12-01T00:00:00Z") } };
    const a = analyseArticle(expired, config, { now: NOW });
    expect(a.reviewBy).toEqual(expired.packet.expiresAt);
    expect(a.reports.map((r) => r.id)).toContain("expired");
  });

  it("still asks for a download when the keyword is plural, and keeps a CTA-page link hidden across URL forms", async () => {
    const i = await input();
    const plural = { ...i, packet: { ...i.packet, primaryKeyword: "Sales pipeline templates", secondaryKeywords: [] } };
    expect(analyseArticle(plural, config, { now: NOW }).reports.map((r) => r.id)).toContain("asset_missing");
    const body = (u: string) => ({ ...i, revision: { ...i.revision, bodyMarkdown: i.revision.bodyMarkdown.replace("https://nafrok.com/services/crm-pipelines", u) }, packet: { ...i.packet, primaryKeyword: "CRM pipelines", secondaryKeywords: [] } });
    const ids = (u: string) => analyseArticle(body(u), config, { now: NOW }).relatedLinks.map((l) => l.id);
    expect(ids("https://nafrok.com/services/crm-pipelines")).not.toContain("crm-pipelines");
    expect(ids("/services/crm-pipelines#top")).not.toContain("crm-pipelines");
    expect(ids("https://nafrok.com/services/crm-pipelines/?utm=a")).not.toContain("crm-pipelines");
    // another site's page of the same name is not our page
    expect(ids("https://other.test/services/crm-pipelines")).toContain("crm-pipelines");
  });

  it("copes with a body that has no headings and a keyword made only of stop words", async () => {
    const i = await input();
    const odd = { ...i, revision: { ...i.revision, bodyMarkdown: "One plain paragraph." }, packet: { ...i.packet, primaryKeyword: "the best", secondaryKeywords: ["", " "], relatedQuestions: [] } };
    const a = analyseArticle(odd, config, { now: NOW });
    expect(a.structure.sections).toEqual([]);
    expect(a.primary.exact.bodyCount).toBe(0);
    expect(a.secondary).toEqual([]);
  });
});
