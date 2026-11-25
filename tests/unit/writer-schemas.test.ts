import { describe, expect, it } from "vitest";
import { ArticleDoc, ArticleRevisionDoc, INSIGHT_MAX_CHARS } from "@/schemas/writer/article";
import { Outline, unitsOf } from "@/schemas/writer/outline";
import { ART_ID, T0, TOPIC_ID, goodOutline, revision } from "../helpers/writer-builders";

const articleDoc = () => ({
  _id: ART_ID, siteId: "nafrok", topicId: TOPIC_ID, displayKeyword: "Sales pipeline template", packetVersion: 1,
  status: "requested", currentRevision: 0, createdAt: T0, updatedAt: T0,
});

describe("ArticleDoc", () => {
  it("parses a minimal requested article and fills defaults", () => {
    const a = ArticleDoc.parse(articleDoc());
    expect(a.lengthMode).toBe("auto");
    expect(a.draftUnits).toEqual([]);
    expect(a.statusHistory).toEqual([]);
  });
  it("rejects a bad id, an unknown status and an over-long insight", () => {
    expect(ArticleDoc.safeParse({ ...articleDoc(), _id: "article-1" }).success).toBe(false);
    expect(ArticleDoc.safeParse({ ...articleDoc(), status: "approved" }).success).toBe(false);
    expect(ArticleDoc.safeParse({ ...articleDoc(), insight: "x".repeat(INSIGHT_MAX_CHARS) }).success).toBe(true);
    expect(ArticleDoc.safeParse({ ...articleDoc(), insight: "x".repeat(INSIGHT_MAX_CHARS + 1) }).success).toBe(false);
  });
});

describe("ArticleRevisionDoc", () => {
  it("accepts a normal revision and a human revision that says what it was based on", () => {
    expect(ArticleRevisionDoc.safeParse(revision()).success).toBe(true);
    expect(ArticleRevisionDoc.safeParse(revision(2, { source: "human", basedOn: 1, models: [] })).success).toBe(true);
  });
  it("rejects an empty body, a revision number of 0 and a source url that is not a url", () => {
    expect(ArticleRevisionDoc.safeParse(revision(1, { bodyMarkdown: "" })).success).toBe(false);
    expect(ArticleRevisionDoc.safeParse(revision(1, { revision: 0 })).success).toBe(false);
    expect(ArticleRevisionDoc.safeParse(revision(1, { sourcesUsed: [{ url: "not a url" }] })).success).toBe(false);
  });
  it("rejects a check failure with an unknown check id", () => {
    const bad = revision(1, { checks: { version: 1, passed: false, failures: [{ id: "C99" as never, message: "x" }], notes: [] } });
    expect(ArticleRevisionDoc.safeParse(bad).success).toBe(false);
  });
});

describe("Outline", () => {
  it("accepts a good outline and groups it into units", () => {
    const o = Outline.parse(goodOutline());
    expect(unitsOf(o).map((u) => [u.unit, u.sections.map((s) => s.id)])).toEqual([[1, ["s1", "s2"]], [2, ["s3", "s4"]], [3, ["s5", "s6"]]]);
  });

  const mutate = (fn: (o: ReturnType<typeof goodOutline>) => void) => {
    const o = goodOutline();
    fn(o);
    return Outline.safeParse(o);
  };
  const messages = (r: ReturnType<typeof Outline.safeParse>) => (r.success ? [] : r.error.issues.map((i) => i.message));

  it("needs the intro first and the call to action last", () => {
    expect(messages(mutate((o) => { o.sections[0]!.kind = "body"; o.sections[0]!.heading = "Intro"; })).join()).toMatch(/first section must be the intro/);
    expect(messages(mutate((o) => { o.sections[5]!.kind = "body"; })).join()).toMatch(/last section must be the call to action/);
  });
  it("gives the intro no heading and every other section one", () => {
    expect(messages(mutate((o) => { o.sections[0]!.heading = "Introduction"; })).join()).toMatch(/intro has no heading/);
    expect(messages(mutate((o) => { o.sections[2]!.heading = " "; })).join()).toMatch(/only the intro may have an empty heading/);
  });
  it("refuses duplicate ids and duplicate headings", () => {
    expect(messages(mutate((o) => { o.sections[1]!.id = "s1"; })).join()).toMatch(/duplicate section id/);
    expect(messages(mutate((o) => { o.sections[3]!.heading = "example stages"; })).join()).toMatch(/headings must be unique/);
  });
  it("needs units that run 1, 2, 3 in order without gaps", () => {
    expect(messages(mutate((o) => { o.sections[4]!.unit = 5; o.sections[5]!.unit = 5; })).join()).toMatch(/draft units must run/);
    expect(messages(mutate((o) => { o.sections[2]!.unit = 1; o.sections[3]!.unit = 1; o.sections[4]!.unit = 2; o.sections[5]!.unit = 1; })).join()).toMatch(/draft units must run/);
    expect(messages(mutate((o) => { o.sections.forEach((s) => (s.unit += 1)); })).join()).toMatch(/draft units must run/);
  });
  it("limits the number of sections", () => {
    expect(Outline.safeParse({ ...goodOutline(), sections: goodOutline().sections.slice(0, 2) }).success).toBe(false);
    const many = Array.from({ length: 11 }, (_, i) => ({ ...goodOutline().sections[1]!, id: `s${i + 1}`, heading: `H${i}`, unit: 1 }));
    expect(Outline.safeParse({ ...goodOutline(), sections: many }).success).toBe(false);
  });
});

describe("Engine 2 indexes", () => {
  it("makes one article per topic and one row per revision unique in the database", async () => {
    const { INDEXES } = await import("@/lib/db/indexes");
    const uniq = (c: "articles" | "articleRevisions") => INDEXES[c].filter((i) => i.unique).map((i) => JSON.stringify(i.key));
    expect(uniq("articles")).toEqual([JSON.stringify({ siteId: 1, topicId: 1 })]);
    expect(uniq("articleRevisions")).toEqual([JSON.stringify({ articleId: 1, revision: -1 })]);
  });
});
