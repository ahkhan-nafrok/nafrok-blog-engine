import type { Engine1Config } from "@/schemas/config";
import { cleanWebText, findInjection } from "@/tools/text/untrusted";
import type { Heading } from "@/tools/headings/types";
import type { TopicDoc } from "@/schemas";
import { normalizeForMatch } from "../quality-gate/text";
import { promptHeadings } from "./clean";

export const MAX_PAGES = 5;
export const MAX_KEYWORD_CANDIDATES = 30;
const PROMPT_HEADINGS_PER_PAGE = 25;

export type PageRead = { url: string; title: string; domain: string; snippet: string; headings: Heading[] };
export type SerpSnapshot = { query: string; retrievedAt: Date; related: string[]; paa: string[] };

export type BriefContext = {
  /** The JSON object sent to the model. */
  input: Record<string, unknown>;
  keywordById: Map<string, string>;
  headingById: Map<string, string>;
  pageById: Map<string, PageRead>;
};

/** Related searches and People-also-ask, cleaned, deduplicated, capped. They are the ONLY keyword candidates. */
export function keywordCandidates(serp: SerpSnapshot): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of [...serp.related, ...serp.paa]) {
    const text = cleanWebText(raw, 140);
    const key = normalizeForMatch(text);
    if (!key || seen.has(key) || findInjection(text)) continue;
    seen.add(key);
    out.push(text);
    if (out.length >= MAX_KEYWORD_CANDIDATES) break;
  }
  return out;
}

/** Builds what the model sees AND the lookup tables used to turn its ids back into real text. */
export function buildBriefContext(topic: TopicDoc, serp: SerpSnapshot, pages: PageRead[], config: Engine1Config): BriefContext {
  const keywordById = new Map<string, string>();
  const keywordItems = keywordCandidates(serp).map((text, i) => {
    keywordById.set(`k${i + 1}`, text);
    return { id: `k${i + 1}`, text };
  });
  const headingById = new Map<string, string>();
  const pageById = new Map<string, PageRead>();
  const pageItems = pages.map((p, i) => {
    const id = `s${i + 1}`;
    pageById.set(id, p);
    const headings = promptHeadings(p.headings, PROMPT_HEADINGS_PER_PAGE).map((text, j) => {
      headingById.set(`${id}.h${j + 1}`, text);
      return { id: `${id}.h${j + 1}`, text };
    });
    return { id, url: p.url, title: p.title, snippet: p.snippet, headings };
  });
  const q = config.thresholds.qualityGate;
  return {
    keywordById,
    headingById,
    pageById,
    input: {
      site: { name: config.site.siteName, audience: config.site.audienceSummary },
      services: config.servicesMap.services.map((s) => ({ id: s.id, name: s.name })),
      topic: {
        keyword: topic.displayKeyword,
        type: topic.type,
        intent: topic.intent ?? null,
        funnelStage: topic.funnelStage ?? null,
        angleHint: topic.angle ?? null,
        timeSensitive: topic.timeSensitive,
      },
      rules: {
        descriptionWords: [q.descriptionMinWords, q.descriptionMaxWords],
        mustCoverMin: q.mustCoverMin,
        mustCoverMax: q.mustCoverMax,
        mustAvoidMin: q.mustAvoidMin,
        secondaryKeywordsMax: q.secondaryKeywordsMax,
      },
      untrusted: { keywordCandidates: keywordItems, pages: pageItems },
    },
  };
}