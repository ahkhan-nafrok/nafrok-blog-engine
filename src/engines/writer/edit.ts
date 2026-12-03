import type { TopicPacket } from "@/schemas/topic-packet";
import { revisionId, type ArticleRevisionDoc, type LengthMode } from "@/schemas/writer/article";
import type { Outline } from "@/schemas/writer/outline";
import type { WriterConfig } from "@/lib/config/engine-2";
import { CTA_TOKEN } from "./prompts/draft.v1";
import { ctaSentence } from "./checks/revision";
import { CHECKS_VERSION, runChecks } from "./checks/run";
import { countWords } from "./text";

/**
 * Engine 2, the editor (pure part): turns the owner's edited title, summary and body into a NEW revision of the article.
 * Revisions are immutable: an edit never changes revision N, it makes revision N+1 (source "human", basedOn N).
 * Checks C1 to C11 run again on the new text; length and structure differences are notes for a human edit, everything
 * else (invented numbers, banned phrases, links, headings, injection) still fails and holds the article.
 * No model call, no database: the action loads and saves, this file decides.
 */
export const EDIT_LIMITS = { titleMax: 120, titleMin: 5, summaryMin: 20, summaryMax: 500, bodyMin: 200, bodyMax: 60_000 } as const;

export type EditInput = {
  /** The revision the editor started from: the article's current revision. */
  previous: ArticleRevisionDoc;
  title: string;
  summary: string;
  body: string;
  packet: TopicPacket;
  outline: Outline;
  insight?: string | undefined;
  lengthMode: LengthMode;
  config: WriterConfig;
  now: Date;
};

export type EditResult =
  | { ok: true; revision: ArticleRevisionDoc; status: "drafted" | "held"; note: string }
  | { ok: false; problems: string[]; unchanged?: boolean };

const clip = (s: string, n: number): string => (s.length <= n ? s : `${s.slice(0, n - 1)}…`);

/** Line endings to \n, trailing spaces off, no run of more than one blank line, trimmed. The same cleaning for text and for the unchanged test. */
export function cleanEditedText(s: string): string {
  return s.replace(/\r\n?/g, "\n").replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
}

/** One claim per [VERIFY] marker: the sentence it sits in, without the marker. Keeps the one-to-one rule of check C4 true by construction. */
export function claimsFromMarkers(body: string, previous: string[]): string[] {
  const count = (body.match(/\[VERIFY\]/g) ?? []).length;
  if (count === previous.length) return [...previous];
  const out: string[] = [];
  for (const line of body.split("\n")) {
    if (!line.includes("[VERIFY]")) continue;
    let before = "";
    for (const part of line.split(/(?<=[.!?])\s+/)) {
      const hits = part.split("[VERIFY]").length - 1;
      const own = part.replace(/\[VERIFY\]/g, "").replace(/\s+/g, " ").trim();
      if (hits > 0) {
        // A marker that stands alone after a sentence belongs to that sentence (the same reading as check C5).
        const text = clip(own || before, 200) || "Marked for checking";
        for (let i = 0; i < hits; i++) out.push(text);
      }
      if (own) before = own;
    }
  }
  return out;
}

export function buildHumanRevision(input: EditInput): EditResult {
  const title = cleanEditedText(input.title).replace(/\s+/g, " ");
  const summary = cleanEditedText(input.summary).replace(/\s+/g, " ");
  const body = cleanEditedText(input.body);
  const p = input.previous;

  const problems: string[] = [];
  if (title.length < EDIT_LIMITS.titleMin || title.length > EDIT_LIMITS.titleMax) problems.push(`The title must be ${EDIT_LIMITS.titleMin} to ${EDIT_LIMITS.titleMax} characters (it is ${title.length}).`);
  if (summary.length < EDIT_LIMITS.summaryMin || summary.length > EDIT_LIMITS.summaryMax) problems.push(`The summary must be ${EDIT_LIMITS.summaryMin} to ${EDIT_LIMITS.summaryMax} characters (it is ${summary.length}).`);
  if (body.length < EDIT_LIMITS.bodyMin) problems.push(`The article text is too short (at least ${EDIT_LIMITS.bodyMin} characters).`);
  if (body.length > EDIT_LIMITS.bodyMax) problems.push(`The article text is too long (at most ${EDIT_LIMITS.bodyMax.toLocaleString("en-IN")} characters).`);
  if (body.includes(CTA_TOKEN)) problems.push(`The text still contains the placeholder ${CTA_TOKEN}. The call to action must be the real link.`);
  if (/^[ \t]{0,3}#[ \t]+\S/m.test(body)) problems.push("The text has an H1 line (one # at the start of a line). The title is added separately; start sections with ##.");
  if (problems.length) return { ok: false, problems };

  if (title === p.title && summary === p.summary && body === cleanEditedText(p.bodyMarkdown)) {
    return { ok: false, problems: ["Nothing was changed, so no new revision was made."], unchanged: true };
  }

  const revisionNumber = p.revision + 1;
  const candidate: ArticleRevisionDoc = {
    _id: revisionId(p.articleId, revisionNumber),
    articleId: p.articleId,
    topicId: p.topicId,
    siteId: p.siteId,
    revision: revisionNumber,
    source: "human",
    basedOn: p.revision,
    title,
    summary,
    bodyMarkdown: body,
    // The sources are the ones the generated draft used; an edit does not know which facts a new sentence relies on.
    sourcesUsed: p.sourcesUsed,
    claimsToVerify: claimsFromMarkers(body, p.claimsToVerify),
    unresolvedQuestions: p.unresolvedQuestions,
    wordCount: countWords(body),
    ctaUsed: ctaSentence(body, input.packet),
    checks: { version: input.config.rules.version, passed: true, failures: [], notes: [] },
    ruleVersions: { ...p.ruleVersions, writerRules: input.config.rules.version, writerChecks: CHECKS_VERSION, packetVersion: input.packet.packetVersion },
    models: [],
    tokens: { input: 0, output: 0 },
    costUsd: 0,
    createdAt: input.now,
  };
  const checks = runChecks({ revision: candidate, packet: input.packet, outline: input.outline, insight: input.insight, lengthMode: input.lengthMode, config: input.config });
  const revision: ArticleRevisionDoc = { ...candidate, checks };
  const status = checks.passed ? "drafted" : "held";
  const failed = [...new Set(checks.failures.map((f) => f.id))];
  const note = checks.passed ? `human edit r${revisionNumber}: checks passed (${revision.wordCount} words)` : `human edit r${revisionNumber}: held, ${failed.join(", ")} failed`;
  return { ok: true, revision, status, note };
}
