import { describe, expect, it } from "vitest";
import { buildRevision } from "@/engines/writer/checks/revision";
import { runChecks } from "@/engines/writer/checks/run";
import { buildHumanRevision, claimsFromMarkers, cleanEditedText, type EditInput } from "@/engines/writer/edit";
import { loadWriterConfig } from "@/lib/config/engine-2";
import type { ArticleRevisionDoc, DraftUnitDoc } from "@/schemas/writer/article";
import { MemoryArticleStore } from "../helpers/memory-article-store";
import { ART_ID, goodOutline, newArticle, T0, TOPIC_ID } from "../helpers/writer-builders";
import { CTA_URL, makePacket } from "../helpers/writer-packet";

const config = loadWriterConfig();
const NAMES = ["alpha", "bravo", "charlie", "delta", "echo", "foxtrot", "golf", "hotel", "india", "juliet", "kilo", "lima", "mike", "november", "oscar", "papa", "quebec", "romeo", "sierra", "tango", "uniform", "victor", "whiskey", "xray", "yankee", "zulu"];
/** A distinct 40-word paragraph with no digits. */
const para = (i: number): string =>
  `Teams keep deals moving when each row names an owner and a next step, so the ${NAMES[i % 26]} column matters, and the ${NAMES[(i * 7 + 3) % 26]} habit keeps notes honest, while the ${NAMES[(i * 5 + 11) % 26]} review stops stale rows from hiding real problems in the plain weekly sheet.`;

/** A generated article that passes every check, built through the real pipeline code. */
function baseRevision(): ArticleRevisionDoc {
  const o = goodOutline();
  let n = 0;
  const byUnit = new Map<number, string[]>();
  for (const s of o.sections) {
    let text = Array.from({ length: 4 }, () => para(n++)).join("\n\n");
    if (s.id === "s1") text = `A sales pipeline template is a simple sheet that shows where every deal stands.\n\n${text}`;
    if (s.kind === "cta") text += `\n\nIf you want help, talk to NAFROK about [CRM pipelines](${CTA_URL}).`;
    byUnit.set(s.unit, [...(byUnit.get(s.unit) ?? []), s.heading ? `## ${s.heading}\n\n${text}` : text]);
  }
  const units: DraftUnitDoc[] = [...byUnit.entries()].map(([u, parts]) => ({
    unit: u, markdown: parts.join("\n\n"), summary: `Unit ${u}`, claimsToVerify: [], factsUsed: [1], inputTokens: 1000, outputTokens: 500, costUsd: 0.004,
  }));
  return buildRevision({
    articleId: ART_ID, topicId: TOPIC_ID, siteId: "nafrok", revision: 1, packet: makePacket(), outline: o, units, lengthMode: "auto", config,
    promptVersions: { outline: 3, draft: 2 }, models: ["gpt-6.1-terra"], now: T0,
  }).revision;
}

const base = baseRevision();
function edit(over: Omit<Partial<EditInput>, "body"> & { body?: (b: string) => string } = {}) {
  const { body, ...rest } = over;
  return buildHumanRevision({
    previous: base, title: base.title, summary: base.summary, body: body ? body(base.bodyMarkdown) : `${base.bodyMarkdown}\n\nOne more plain sentence for the reader.`,
    packet: makePacket(), outline: goodOutline(), lengthMode: "auto", config, now: new Date("2026-12-04T10:00:00Z"), ...rest,
  });
}
const failed = (r: ReturnType<typeof edit>) => (r.ok ? [...new Set(r.revision.checks.failures.map((f) => f.id))] : []);

describe("the base article used by these tests", () => {
  it("passes every check, so any failure below comes from the edit", () => {
    expect(base.checks.failures).toEqual([]);
    expect(base.checks.passed).toBe(true);
  });
});

describe("human edit: the new revision", () => {
  it("is revision N+1, source human, basedOn N, with no model cost, and the old revision is untouched", () => {
    const before = structuredClone(base);
    const r = edit();
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.revision).toMatchObject({ revision: 2, source: "human", basedOn: 1, models: [], costUsd: 0, tokens: { input: 0, output: 0 }, _id: `arv_${ART_ID}_2` });
    expect(r.revision.createdAt).toEqual(new Date("2026-12-04T10:00:00Z"));
    expect(r.revision.ruleVersions["writerChecks"]).toBeDefined();
    expect(r.status).toBe("drafted");
    expect(base).toEqual(before);
  });
  it("recounts words and keeps the sources of the draft", () => {
    const r = edit();
    if (!r.ok) throw new Error("expected ok");
    expect(r.revision.wordCount).toBe(base.wordCount + 7);
    expect(r.revision.sourcesUsed).toEqual(base.sourcesUsed);
  });
  it("says nothing changed when nothing changed (line endings and trailing spaces do not count)", () => {
    const r = buildHumanRevision({ previous: base, title: base.title, summary: base.summary, body: base.bodyMarkdown.replace(/\n/g, "\r\n") + "  \n", packet: makePacket(), outline: goodOutline(), lengthMode: "auto", config, now: T0 });
    expect(r).toMatchObject({ ok: false, unchanged: true });
  });
  it("cleans line endings, trailing spaces and blank-line runs", () => {
    expect(cleanEditedText("a  \r\n\r\n\r\n\r\nb \n")).toBe("a\n\nb");
  });
});

describe("human edit: refused before saving", () => {
  const problems = (r: ReturnType<typeof edit>) => (r.ok ? [] : r.problems.join(" "));
  it("a short title", () => expect(problems(edit({ title: "Hi" }))).toContain("title"));
  it("a short summary", () => expect(problems(edit({ summary: "Too short" }))).toContain("summary"));
  it("a body that is too short", () => expect(problems(edit({ body: () => "tiny" }))).toContain("too short"));
  it("the placeholder token", () => expect(problems(edit({ body: (b) => `${b}\n\nTalk to us about {{CTA}}.` }))).toContain("{{CTA}}"));
  it("an H1 line", () => expect(problems(edit({ body: (b) => `# A title\n\n${b}` }))).toContain("H1"));
});

describe("human edit: checks run again", () => {
  it("an invented figure holds the article (C5), and the revision is still saved complete", () => {
    const r = edit({ body: (b) => `${b}\n\nThis alone raises sales by 37% for most teams.` });
    expect(failed(r)).toContain("C5");
    if (r.ok) expect(r.status).toBe("held");
  });
  it("the same figure marked [VERIFY] passes, and one claim is written for the marker", () => {
    const r = edit({ body: (b) => `${b}\n\nThis alone raises sales by 37% for most teams. [VERIFY]` });
    expect(failed(r)).not.toContain("C5");
    expect(failed(r)).not.toContain("C4");
    if (r.ok) expect(r.revision.claimsToVerify).toEqual(["This alone raises sales by 37% for most teams."]);
  });
  it("removing the call-to-action link fails C8", () => {
    expect(failed(edit({ body: (b) => b.replace(`[CRM pipelines](${CTA_URL})`, "CRM pipelines") }))).toContain("C8");
  });
  it("adding another link fails C8", () => {
    expect(failed(edit({ body: (b) => `${b}\n\nSee [this page](https://example.com/x).` }))).toContain("C8");
  });
  it("a banned phrase fails C6", () => {
    expect(failed(edit({ body: (b) => `${b}\n\nThis setup brings guaranteed results for teams.` }))).toContain("C6");
  });
});

describe("human edit: structure and length are the owner's call", () => {
  it("renaming a section heading is a note, not a failure", () => {
    const r = edit({ body: (b) => b.replace("## Example stages", "## Stages to start with") });
    expect(failed(r)).not.toContain("C3");
    if (r.ok) expect(r.revision.checks.notes.join(" ")).toContain("heading is not in the body");
  });
  it("the same rename on a generated (engine2) article is a C3 failure", () => {
    const renamed = { ...base, bodyMarkdown: base.bodyMarkdown.replace("## Example stages", "## Stages to start with") };
    const checks = runChecks({ revision: renamed, packet: makePacket(), outline: goodOutline(), lengthMode: "auto", config });
    expect(checks.failures.map((f) => f.id)).toContain("C3");
  });
  it("a word count outside the range is a note (C2 does not fail)", () => {
    const r = edit({ body: (b) => b.split("\n\n").slice(0, 14).join("\n\n") });
    expect(failed(r)).not.toContain("C2");
    if (r.ok) expect(r.revision.checks.notes.join(" ")).toContain("human edit:");
  });
});

describe("claimsFromMarkers", () => {
  it("keeps the earlier claims when the marker count is unchanged", () => {
    expect(claimsFromMarkers("One. [VERIFY]", ["Earlier claim"])).toEqual(["Earlier claim"]);
  });
  it("writes one claim per marker otherwise", () => {
    expect(claimsFromMarkers("First claim here. [VERIFY] Plain line. Second one [VERIFY].", [])).toHaveLength(2);
  });
});

describe("saving a human revision (the conditional rules)", () => {
  async function drafted() {
    const store = new MemoryArticleStore();
    await store.createRequested(newArticle());
    const a = store.articles.get(ART_ID)!;
    a.status = "drafted";
    a.currentRevision = 1;
    store.revisions.push(structuredClone(base));
    return store;
  }
  const next = (): ArticleRevisionDoc => {
    const r = edit();
    if (!r.ok) throw new Error("expected ok");
    return r.revision;
  };

  it("applies when the article is finished and still on the revision the edit started from", async () => {
    const store = await drafted();
    expect(await store.saveHumanRevision({ articleId: ART_ID, basedOn: 1, revision: next(), status: "drafted", at: T0, note: "human edit r2" })).toBe("applied");
    expect(store.articles.get(ART_ID)).toMatchObject({ currentRevision: 2, status: "drafted" });
    expect(store.articles.get(ART_ID)?.statusHistory.at(-1)).toMatchObject({ from: "drafted", to: "drafted", by: "admin" });
    expect((await store.listRevisions(ART_ID)).map((r) => [r.revision, r.source])).toEqual([[2, "human"], [1, "engine2"]]);
  });
  it("is stale when someone saved first, and writes nothing", async () => {
    const store = await drafted();
    store.articles.get(ART_ID)!.currentRevision = 2;
    expect(await store.saveHumanRevision({ articleId: ART_ID, basedOn: 1, revision: next(), status: "drafted", at: T0, note: "x" })).toBe("stale");
    expect(store.revisions).toHaveLength(1);
  });
  it("is stale while the article is still being written, and takes back its own row", async () => {
    const store = await drafted();
    store.articles.get(ART_ID)!.status = "writing";
    expect(await store.saveHumanRevision({ articleId: ART_ID, basedOn: 1, revision: next(), status: "drafted", at: T0, note: "x" })).toBe("stale");
    expect(store.revisions).toHaveLength(1);
  });
  it("a repeated identical save is harmless, and a different text for the same number is refused", async () => {
    const store = await drafted();
    const rev = next();
    expect(await store.saveHumanRevision({ articleId: ART_ID, basedOn: 1, revision: rev, status: "drafted", at: T0, note: "x" })).toBe("applied");
    store.articles.get(ART_ID)!.currentRevision = 1; // pretend the article update was lost
    expect(await store.saveHumanRevision({ articleId: ART_ID, basedOn: 1, revision: rev, status: "drafted", at: T0, note: "x" })).toBe("applied");
    store.articles.get(ART_ID)!.currentRevision = 1;
    expect(await store.saveHumanRevision({ articleId: ART_ID, basedOn: 1, revision: { ...rev, bodyMarkdown: `${rev.bodyMarkdown} Different.` }, status: "drafted", at: T0, note: "x" })).toBe("stale");
  });
});
