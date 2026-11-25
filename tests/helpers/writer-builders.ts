import type { NewArticle } from "@/engines/writer/ports";
import { revisionId, type ArticleRevisionDoc, type DraftUnitDoc } from "@/schemas/writer/article";
import type { Outline } from "@/schemas/writer/outline";

export const ART_ID = "art_11111111-1111-1111-1111-111111111111";
export const TOPIC_ID = "top_400f9077-0679-4a4b-898a-6c4157d853d5";
export const T0 = new Date("2026-11-25T10:00:00Z");

export function newArticle(over: Partial<NewArticle> = {}): NewArticle {
  return {
    id: ART_ID, siteId: "nafrok", topicId: TOPIC_ID, displayKeyword: "Sales pipeline template",
    packetVersion: 1, lengthMode: "auto", now: T0, ...over,
  };
}

export function goodOutline(): Outline {
  return {
    title: "Sales Pipeline Template for Indian SMEs",
    summary: "A simple spreadsheet pipeline template and when to move it into a CRM. Built for owners who track deals on WhatsApp.",
    sections: [
      { id: "s1", heading: "", purpose: "Answer what a sales pipeline template is and who needs one.", covers: [0], kind: "intro", targetWords: 150, unit: 1 },
      { id: "s2", heading: "The fields to track", purpose: "List the columns of the template.", covers: [0], kind: "body", targetWords: 250, unit: 1 },
      { id: "s3", heading: "Example stages", purpose: "Suggest stages and say they must fit the business.", covers: [1, 2], kind: "body", targetWords: 300, unit: 2 },
      { id: "s4", heading: "Handling WhatsApp leads", purpose: "Record source and next action.", covers: [3], kind: "body", targetWords: 200, unit: 2 },
      { id: "s5", heading: "Keeping it current", purpose: "Upkeep habits.", covers: [4], kind: "body", targetWords: 200, unit: 3 },
      { id: "s6", heading: "When to move to a CRM", purpose: "Signs and handoff, then the call to action.", covers: [5], kind: "cta", targetWords: 200, unit: 3 },
    ],
  };
}

export function unit(n: number, over: Partial<DraftUnitDoc> = {}): DraftUnitDoc {
  return { unit: n, markdown: `Draft text of unit ${n}.`, summary: `Unit ${n} summary`, claimsToVerify: [], factsUsed: [], inputTokens: 1000, outputTokens: 500, costUsd: 0.004, ...over };
}

export function revision(n = 1, over: Partial<ArticleRevisionDoc> = {}): ArticleRevisionDoc {
  return {
    _id: revisionId(ART_ID, n), articleId: ART_ID, topicId: TOPIC_ID, siteId: "nafrok", revision: n, source: "engine2",
    title: "Sales Pipeline Template for Indian SMEs", summary: "A short summary of the article.", bodyMarkdown: "Opening paragraph.\n\n## Fields\n\nText.",
    sourcesUsed: [], claimsToVerify: [], unresolvedQuestions: [], wordCount: 1500, ctaUsed: "Talk to NAFROK about CRM pipelines.",
    checks: { version: 1, passed: true, failures: [], notes: [] }, ruleVersions: { writerPrompt: 1 }, models: ["gpt-6.1-terra"],
    tokens: { input: 9000, output: 4000 }, costUsd: 0.03, createdAt: T0, ...over,
  };
}
