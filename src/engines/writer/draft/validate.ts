import type { OutlineSection } from "@/schemas/writer/outline";
import type { WriterRules } from "@/schemas/writer/config";
import { keyFactNumber } from "../brief";
import { CTA_TOKEN } from "../prompts/draft.v1";
import { countBrandMentions, countWords } from "../text";
import type { DraftOutput } from "./schema";

export type UnitSpec = {
  unit: number;
  sections: OutlineSection[];
  /** How many key facts the brief offered (ids f1..fN). */
  factCount: number;
  /** Brand mentions still allowed in these sections (the closing section gets one more). */
  brandLeft: number;
  /** The call to action, used to replace the token. Present when this unit holds the closing section. */
  cta?: { serviceName: string; url: string };
};

export type ValidatedUnit = {
  markdown: string;
  summary: string;
  claimsToVerify: string[];
  factsUsed: number[];
  words: number;
  problems: string[];
  notes: string[];
};

const URLISH = /(https?:\/\/|www\.)\S+|\]\(/i;
const BAD_HEADING = /^[ \t]{0,3}#{1,2}[ \t]+\S/m;
const FAQ_MIN = 3;
const FAQ_MAX = 6;
const FAQ_MIN_ANSWER_WORDS = 15;

/**
 * Checks one draft unit and builds its Markdown. Never throws. Problems are written so they can be handed back to the
 * model as-is on the one retry. Deterministic repairs (no model call): a repeated heading line, a stray token, extra
 * blank lines, unknown fact ids.
 */
export function validateUnit(out: DraftOutput, spec: UnitSpec, rules: Pick<WriterRules, "draft" | "checks" | "bannedPhrases">): ValidatedUnit {
  const problems: string[] = [];
  const notes: string[] = [];
  const want = spec.sections.map((s) => s.id);
  const got = out.sections.map((s) => s.id);
  if (got.length !== want.length || got.some((id, i) => id !== want[i])) {
    problems.push(`return exactly these section ids in this order: ${want.join(", ")} (you returned: ${got.join(", ") || "none"})`);
  }

  const parts: string[] = [];
  let words = 0;
  let target = 0;
  let brand = 0;
  let verifyMarkers = 0;
  const byId = new Map(out.sections.map((s) => [s.id, s.markdown]));

  for (const s of spec.sections) {
    target += s.targetWords;
    let body = (byId.get(s.id) ?? "").replace(/\r\n?/g, "\n").trim();
    if (s.heading) {
      // The model sometimes repeats the heading it was told not to write: drop that first line.
      const first = body.split("\n", 1)[0] ?? "";
      if (/^#{1,6}\s/.test(first) && first.replace(/^#{1,6}\s+/, "").trim().toLowerCase() === s.heading.trim().toLowerCase()) {
        body = body.slice(first.length).trim();
        notes.push(`${s.id}: repeated heading removed`);
      }
    }
    body = body.replace(/\n{3,}/g, "\n\n");
    if (!body) { problems.push(`${s.id}: the body is empty`); continue; }

    if (BAD_HEADING.test(body)) problems.push(`${s.id}: contains an H1 or H2 heading; write the body only (H3 is allowed)`);
    if (URLISH.test(body)) problems.push(`${s.id}: contains a URL or link; never write links`);

    const tokens = body.split(CTA_TOKEN).length - 1;
    if (s.kind === "cta") {
      if (tokens !== 1) problems.push(`${s.id}: the call to action needs the token ${CTA_TOKEN} exactly once (found ${tokens})`);
    } else if (tokens > 0) {
      problems.push(`${s.id}: the token ${CTA_TOKEN} belongs only in the closing section`);
    }
    if (tokens === 1 && s.kind === "cta" && spec.cta) {
      const label = spec.cta.serviceName.replace(/[[\]]/g, "");
      body = body.replace(CTA_TOKEN, `[${label}](${spec.cta.url})`);
    } else if (tokens > 0) {
      body = body.split(CTA_TOKEN).join(spec.cta?.serviceName ?? ""); // keep the text readable even when flagged
    }

    if (s.kind === "faq") {
      const questions = [...body.matchAll(/^[ \t]{0,3}###[ \t]+(.+?)[ \t#]*$/gm)].map((m) => m[1] ?? "");
      if (questions.length < FAQ_MIN || questions.length > FAQ_MAX) problems.push(`${s.id}: write ${FAQ_MIN} to ${FAQ_MAX} questions, each as an H3 line (you wrote ${questions.length})`);
      const notQuestions = questions.filter((q) => !q.trim().endsWith("?"));
      if (notQuestions.length) problems.push(`${s.id}: every H3 in the FAQ must be a question ending with "?"`);
      const unanswered = body.split(/^[ \t]{0,3}###[ \t]+.*$/m).slice(1).filter((a) => countWords(a) < FAQ_MIN_ANSWER_WORDS).length;
      if (unanswered) problems.push(`${s.id}: ${unanswered} question(s) have no real answer; answer each in at least ${FAQ_MIN_ANSWER_WORDS} words`);
    }

    const w = countWords(body);
    words += w;
    if (w < s.targetWords * rules.draft.sectionMinRatio || w > s.targetWords * rules.draft.sectionMaxRatio) {
      problems.push(`${s.id}: ${w} words; aim for about ${s.targetWords} (acceptable ${Math.ceil(s.targetWords * rules.draft.sectionMinRatio)} to ${Math.floor(s.targetWords * rules.draft.sectionMaxRatio)})`);
    }
    const lower = body.toLowerCase();
    const hits = rules.bannedPhrases.filter((p) => lower.includes(p));
    if (hits.length) problems.push(`${s.id}: remove these phrases: ${hits.map((h) => `"${h}"`).join(", ")}`);
    brand += countBrandMentions(body);
    verifyMarkers += (body.match(/\[VERIFY\]/g) ?? []).length;
    parts.push(s.heading ? `## ${s.heading}\n\n${body}` : body);
  }

  if (target > 0 && (words < target * rules.draft.unitMinRatio || words > target * rules.draft.unitMaxRatio)) {
    problems.push(`these sections total ${words} words; they should total about ${target}`);
  }
  const brandAllowed = spec.brandLeft + (spec.sections.some((s) => s.kind === "cta") ? 1 : 0);
  if (brand > brandAllowed) problems.push(`NAFROK is mentioned ${brand} times; at most ${brandAllowed} here`);

  const claims = out.claimsToVerify.map((c) => c.trim()).filter(Boolean);
  if (verifyMarkers !== claims.length) problems.push(`there are ${verifyMarkers} [VERIFY] markers but ${claims.length} claimsToVerify entries; they must match one to one`);
  if (verifyMarkers > rules.checks.verifyMarkersMax) problems.push(`too many [VERIFY] markers (${verifyMarkers}); write generally instead`);

  const facts = new Set<number>();
  for (const id of out.factsUsed) {
    const n = keyFactNumber(id);
    if (n === null || n < 1 || n > spec.factCount) notes.push(`unknown fact id "${id}" ignored`);
    else facts.add(n);
  }

  const summary = out.summary.replace(/\s+/g, " ").trim().slice(0, 300);
  if (!summary) problems.push("summary is empty");
  return { markdown: parts.join("\n\n"), summary, claimsToVerify: claims, factsUsed: [...facts].sort((a, b) => a - b), words, problems, notes };
}

