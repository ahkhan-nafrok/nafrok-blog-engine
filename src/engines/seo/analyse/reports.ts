import type { SeoRules } from "@/schemas/seo/config";
import type { SeoReport } from "@/schemas/seo/store";
import type { SeoInput } from "../contract";
import type { Placement } from "./keywords";
import type { QuestionCoverage } from "./questions";
import type { FaqItem, Structure } from "./structure";
import { contentStems, stem, words } from "./text";

export type OtherPost = { articleId: string; primaryKeyword: string };

export type ReportInput = {
  input: SeoInput;
  rules: SeoRules;
  structure: Structure;
  primary: Placement;
  secondary: Placement[];
  questions: QuestionCoverage[];
  faq: FaqItem[];
  answerFirst: boolean;
  others: OtherPost[];
  now: Date;
};

const list = (xs: string[]) => xs.map((x) => `"${x}"`).join(", ");
const OVERLAP = 0.6;
const DOWNLOAD = /\.(xlsx|xls|csv|pdf|docx)(\?|#|$)|docs\.google\.com\/|drive\.google\.com\//i;

/**
 * Plain findings for the owner. Reports never change the article and never block anything by themselves.
 * "action": worth doing before publishing. "warn": worth a look. "info": for the record.
 */
export function buildReports(r: ReportInput): SeoReport[] {
  const out: SeoReport[] = [];
  const add = (id: string, severity: SeoReport["severity"], finding: string, suggestion?: string) =>
    out.push({ id, severity, finding, ...(suggestion ? { suggestion } : {}) });
  const { input, rules, primary: p, structure: s } = r;
  const kw = p.keyword;

  if (!p.words.title) add("keyword_title", "action", `The title does not carry the words of "${kw}".`, "Work the keyword into the title.");
  if (!p.words.intro) add("keyword_intro", "action", `The first ${rules.analysis.introWords} words do not carry "${kw}".`, "Name the subject in the opening sentences.");
  if (!p.exact.heading) {
    add("keyword_heading", "warn", `"${kw}" is not in any section heading as written (it appears ${p.exact.bodyCount} time(s) in the body).`, "Name it in one heading where it reads naturally, using the article editor.");
  }
  if (p.exact.bodyCount >= rules.analysis.keywordMinOccurrencesForStuffing && p.density > rules.analysis.keywordMaxDensity) {
    add("keyword_stuffing", "warn", `"${kw}" makes up ${(p.density * 100).toFixed(1)}% of the body.`, "Use it less; write naturally.");
  }
  const absent = r.secondary.filter((x) => !x.words.anywhereTogether).map((x) => x.keyword);
  const loose = r.secondary.filter((x) => x.words.anywhereTogether && x.exact.bodyCount === 0 && !x.exact.title && !x.exact.heading).map((x) => x.keyword);
  if (absent.length) add("secondary_absent", "warn", `Secondary keywords not covered: ${list(absent)}.`, "Add them only where the article really covers that need.");
  if (loose.length) add("secondary_loose", "info", `Covered in other words, not as written: ${list(loose)}.`);

  const missing = r.questions.filter((q) => q.coverage === "missing").map((q) => q.question);
  if (missing.length) add("questions_missing", "warn", `Reader questions not covered: ${list(missing)}.`, "Consider a heading or FAQ answer. Skip any the brief told the writer to avoid.");
  if (!r.faq.length && input.packet.relatedQuestions.length >= rules.analysis.faqMinQuestions) {
    add("faq_absent", "info", `No FAQ section, although the brief has ${input.packet.relatedQuestions.length} related questions.`);
  }

  if (!r.answerFirst) add("answer_first", "warn", "The opening does not answer directly: it needs a short first sentence and the subject early.", "Start with a one-sentence answer.");
  const long = s.headings.filter((h) => h.text.length > rules.analysis.headingMaxChars).map((h) => h.text);
  if (long.length) add("heading_long", "info", `Long headings: ${list(long)}.`);

  const assetStems = new Set(rules.assetTerms.map((t) => stem(t)));
  const wantsAsset = [kw, ...input.packet.secondaryKeywords].some((k) => words(k).some((w) => assetStems.has(stem(w))));
  if (wantsAsset && !s.links.some((l) => DOWNLOAD.test(l.url))) {
    add(
      "asset_missing",
      "action",
      `Searchers for "${kw}" are likely to want a file, and the article offers no download${s.hasTable ? " (only a table in the text)" : ""}.`,
      "Prepare a downloadable copy. The blog page should show the download button around the article, because the article allows only one link.",
    );
  }

  if (!input.article.insight?.trim()) {
    add("insight_missing", "action", "No first-hand experience was added to this article.", "Add something only you know: a client situation (with permission), a mistake you see often, your own method.");
  }
  if (input.revision.sourcesUsed.length < rules.analysis.minSources) add("sources_few", "warn", `Only ${input.revision.sourcesUsed.length} source(s) support the article.`);
  if (input.revision.claimsToVerify.length) add("claims_open", "action", `${input.revision.claimsToVerify.length} claim(s) are still marked for checking.`);

  const expires = input.packet.expiresAt;
  if (expires && expires.getTime() <= r.now.getTime()) add("expired", "action", `The brief expired on ${expires.toISOString().slice(0, 10)}.`, "Check the facts again before publishing.");
  else if (input.packet.timeSensitive) add("time_sensitive", "info", "This topic is time sensitive; review it more often.");

  const mine = contentStems(kw);
  for (const other of r.others) {
    if (other.articleId === input.article._id) continue;
    const theirs = contentStems(other.primaryKeyword);
    const shared = mine.filter((w) => theirs.includes(w)).length;
    const union = new Set([...mine, ...theirs]).size;
    if (union && shared / union >= OVERLAP) {
      add("keyword_overlap", "warn", `Another post targets a very similar keyword ("${other.primaryKeyword}", ${other.articleId}).`, "Two posts for one search compete with each other.");
    }
  }
  return out;
}
