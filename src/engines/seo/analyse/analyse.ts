import type { SeoConfig } from "@/lib/config/engine-3";
import type { SeoReport } from "@/schemas/seo/store";
import type { SeoInput } from "../contract";
import { placeKeyword, type Placement } from "./keywords";
import { relatedLinks, type RelatedLink } from "./links";
import { coverQuestions, type QuestionCoverage } from "./questions";
import { buildReports, type OtherPost } from "./reports";
import { extractFaq, readStructure, type FaqItem, type Structure } from "./structure";
import { firstWords, plainText, words } from "./text";

/** Bump when the analysis logic changes. Part of what makes an SEO packet reproducible. */
export const ANALYSIS_VERSION = 1;

export type SeoAnalysis = {
  version: number;
  structure: Structure;
  primary: Placement;
  secondary: Placement[];
  questions: QuestionCoverage[];
  faq: FaqItem[];
  answerFirst: boolean;
  relatedLinks: RelatedLink[];
  /** When the post should next be looked at. */
  reviewBy: Date;
  reports: SeoReport[];
};

const DAY = 86_400_000;

/**
 * Engine 3, phase E3-1: everything that can be learned about one article with code alone. Pure: no model, no
 * database, no clock of its own. The article is read, never changed.
 */
export function analyseArticle(input: SeoInput, config: SeoConfig, ctx: { now: Date; others?: OtherPost[] }): SeoAnalysis {
  const { revision, packet, article } = input;
  const rules = config.rules;
  const structure = readStructure(revision.bodyMarkdown);
  const doc = { title: revision.title, summary: revision.summary, body: revision.bodyMarkdown, structure };
  const primary = placeKeyword(packet.primaryKeyword, doc, rules.analysis.introWords);
  const secondary = packet.secondaryKeywords.filter((k) => k.trim()).map((k) => placeKeyword(k, doc, rules.analysis.introWords));
  const questions = coverQuestions(packet.relatedQuestions, structure, rules.analysis.questionHeadingMatch);
  const faq = extractFaq(structure, article.outline?.sections.find((s) => s.kind === "faq")?.heading, rules.analysis.faqMinQuestions);

  const opening = structure.intro || plainText(revision.bodyMarkdown);
  const firstSentence = opening.split(/(?<=[.!?])\s+/)[0] ?? "";
  const answerFirst =
    structure.intro.length > 0 &&
    words(firstSentence).length <= rules.analysis.answerFirstSentenceMaxWords &&
    primary.words.intro &&
    words(firstWords(opening, rules.analysis.introWords)).length > 0;

  const related = relatedLinks({
    links: config.links,
    baseUrl: config.site.baseUrl,
    keywords: [packet.primaryKeyword, ...packet.secondaryKeywords],
    title: revision.title,
    body: revision.bodyMarkdown,
    structure,
    max: rules.maxRelatedLinks,
  });

  const days = packet.timeSensitive ? rules.analysis.reviewDaysTimeSensitive : rules.analysis.reviewDaysEvergreen;
  const planned = new Date(ctx.now.getTime() + days * DAY);
  const reviewBy = packet.expiresAt && packet.expiresAt.getTime() < planned.getTime() ? packet.expiresAt : planned;

  const reports = buildReports({ input, rules, structure, primary, secondary, questions, faq, answerFirst, others: ctx.others ?? [], now: ctx.now });
  return { version: ANALYSIS_VERSION, structure, primary, secondary, questions, faq, answerFirst, relatedLinks: related, reviewBy, reports };
}
