import { configVersions } from "@/lib/config/engine-1";
import { NOT_MEASURED, type RiskFlag, type TopicDoc } from "@/schemas";
import type { Engine1Config } from "@/schemas/config";
import { cleanWebText, findInjection } from "@/tools/text/untrusted";
import { BRIEF_PROMPT_VERSION } from "../prompts/brief";
import { GATE_VERSION } from "../quality-gate/gate";
import { containsPhrase, normalizeForMatch, siteKey } from "../quality-gate/text";
import { isUsableFact } from "./clean";
import { keywordCandidates, type BriefContext, type PageRead, type SerpSnapshot } from "./context";
import type { BriefOutput } from "./schema";

const MAX_FACTS = 6;
const MAX_FACT_CHARS = 200;
const MAX_LIST_ITEM_CHARS = 240;
const MAX_OUTLINE_GAPS = 10;
const MAX_RELATED_QUESTIONS = 8;
const QUESTION_START = /^(how|what|why|which|when|where|who|can|is|are|do|does|should|will)\b/i;

export type AssembleArgs = {
  topic: TopicDoc;
  serp: SerpSnapshot;
  pages: PageRead[];
  skipped: Array<{ url: string; reason: string }>;
  ctx: BriefContext;
  brief: BriefOutput;
  model: string;
  version: number;
  config: Engine1Config;
  now: Date;
};

const tidy = (s: string, max: number) => cleanWebText(s, max);

function uniqueText(items: string[], max: number, limit: number): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const text = tidy(raw, max);
    const key = normalizeForMatch(text);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(text);
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * Pure. Turns the model's answer plus the collected data into the packet CANDIDATE (not yet checked). Everything that
 * can be taken from data is taken from data: ids become real text, a fact is kept only when its quote really is in the
 * source it cites, and metrics, flags, dates and the verdict never come from the model. What was dropped is reported in notes.
 */
export function assemblePacket(a: AssembleArgs): { candidate: Record<string, unknown>; notes: string[] } {
  const { topic, ctx, brief, config } = a;
  const notes: string[] = [];
  const primary = topic.displayKeyword;

  // Questions: People-also-ask and question-shaped related searches, exactly as Google showed them.
  const candidates = keywordCandidates(a.serp);
  const paaKeys = new Set(a.serp.paa.map((q) => normalizeForMatch(tidy(q, 140))));
  const relatedQuestions = uniqueText(
    [...candidates.filter((c) => paaKeys.has(normalizeForMatch(c))), ...candidates.filter((c) => QUESTION_START.test(c))],
    140,
    MAX_RELATED_QUESTIONS,
  );

  // Secondary keywords: ids from the supplied candidates only.
  const picked = brief.secondaryKeywordIds.map((id) => ctx.keywordById.get(id.trim()));
  const unknownKw = picked.filter((x) => x === undefined).length;
  if (unknownKw) notes.push(`${unknownKw} secondary keyword id(s) were not in the supplied list and were dropped`);
  const questionKeys = new Set(relatedQuestions.map(normalizeForMatch));
  const secondaryKeywords = uniqueText(
    // A question already listed under relatedQuestions is not repeated as a secondary keyword.
    picked
      .filter((x): x is string => x !== undefined)
      .filter((k) => normalizeForMatch(k) !== normalizeForMatch(primary) && !questionKeys.has(normalizeForMatch(k))),
    140,
    config.thresholds.qualityGate.secondaryKeywordsMax,
  );

  // Outline gaps: ids of headings that were really read.
  const gaps = brief.outlineGapIds.map((id) => ctx.headingById.get(id.trim()));
  if (gaps.some((g) => g === undefined)) notes.push("some outline gap ids were not in the supplied headings and were dropped");
  const outlineGaps = uniqueText(gaps.filter((g): g is string => g !== undefined), 120, MAX_OUTLINE_GAPS);

  // Key facts: a quote must really appear in the title, snippet or headings of the source it cites.
  const keyFacts: Array<{ statement: string; sourceUrl: string; retrievedAt: Date }> = [];
  let droppedFacts = 0;
  let weakFacts = 0;
  for (const f of brief.keyFacts) {
    const page = ctx.pageById.get(f.sourceId.trim());
    const quote = tidy(f.quote, MAX_FACT_CHARS + 1);
    const sourceText = page ? [page.title, page.snippet, ...page.headings.map((h) => h.text)] : [];
    const verbatim = !!page && quote.length >= 12 && quote.length <= MAX_FACT_CHARS && sourceText.some((t) => containsPhrase(t, quote));
    if (verbatim && !isUsableFact(quote)) {
      weakFacts++;
      continue;
    }
    if (!verbatim || keyFacts.some((k) => k.statement === quote)) {
      droppedFacts++;
      continue;
    }
    if (keyFacts.length < MAX_FACTS) keyFacts.push({ statement: quote, sourceUrl: page.url, retrievedAt: a.serp.retrievedAt });
  }
  if (weakFacts) notes.push(`${weakFacts} key fact(s) were dropped: too short, a question, or a bare list rather than a statement`);
  if (droppedFacts) notes.push(`${droppedFacts} key fact(s) were dropped: the quote was not found in the source it cites`);

  const sources = a.pages.map((p) => ({ url: p.url, title: p.title || p.domain, retrievedAt: a.serp.retrievedAt }));

  // Call to action: the service must be one of ours.
  const service = config.servicesMap.services.find((s) => s.id === brief.ctaServiceId.trim());
  if (!service) notes.push(`call to action named an unknown service "${brief.ctaServiceId}"`);
  const base = config.site.baseUrl.replace(/\/$/, "");
  const ctaText = tidy(brief.ctaText, 240);
  const suggestedCTA = service ? `${ctaText} (${service.name}${service.pagePath ? `, ${base}${service.pagePath}` : ""})` : ctaText;

  // Flags come from data, never from the model.
  const sites = new Set(sources.map((s) => siteKey(s.url)));
  const riskFlags: RiskFlag[] = [];
  if (topic.type === "regulatory") riskFlags.push("regulatory");
  if (topic.needsPrimarySource) riskFlags.push("needs_primary_source");
  if (topic.timeSensitive) riskFlags.push("time_sensitive");
  if (sites.size < config.thresholds.qualityGate.minIndependentSourceKinds) riskFlags.push("thin_evidence");

  const planner = topic.evidence.find((e) => e.kind === "keyword_planner_range");
  const cleanList = (items: string[]) => uniqueText(items, MAX_LIST_ITEM_CHARS, 50);
  const mustCover = cleanList(brief.mustCover);
  const mustAvoid = cleanList(brief.mustAvoid);

  const candidate: Record<string, unknown> = {
    _id: `pkt_${topic._id}_v${a.version}`,
    packetVersion: a.version,
    topicId: topic._id,
    siteId: topic.siteId,
    createdAt: a.now,
    models: [a.model],
    ruleVersions: { ...configVersions(config), qualityGate: GATE_VERSION, briefPrompt: BRIEF_PROMPT_VERSION },
    workingTitle: tidy(brief.workingTitle, 160),
    description: tidy(brief.description, 1200),
    targetReader: tidy(brief.targetReader, 240),
    searchIntent: topic.intent,
    funnelStage: topic.funnelStage,
    topicType: topic.type,
    timeSensitive: topic.timeSensitive,
    ...(topic.expiresAt ? { expiresAt: topic.expiresAt } : {}),
    primaryKeyword: primary,
    secondaryKeywords,
    relatedQuestions,
    mustCover,
    mustAvoid,
    outlineGaps,
    keyFacts,
    angle: tidy(brief.angle, 400),
    suggestedCTA,
    sources,
    riskFlags,
    metrics: {
      volume: planner ? String(planner.value) : NOT_MEASURED,
      ...(topic.competitionProxy
        ? {
            competitionProxy: {
              value: topic.competitionProxy.value,
              method: topic.competitionProxy.method,
              label: "proxy, not measured keyword difficulty",
            },
          }
        : {}),
    },
    registryVerdict: topic.verdict,
    trail: {
      serpQuery: a.serp.query,
      serpRetrievedAt: a.serp.retrievedAt,
      relatedSearches: uniqueText(a.serp.related, 140, 40).filter((t) => !findInjection(t)),
      peopleAlsoAsk: uniqueText(a.serp.paa, 140, 40).filter((t) => !findInjection(t)),
      pages: a.pages.map((p) => ({ url: p.url, title: p.title || p.domain, headings: p.headings.map((h) => ({ level: h.level, text: h.text })) })),
      skipped: a.skipped.slice(0, 20),
      gate: { version: GATE_VERSION, notes },
    },
  };
  return { candidate, notes };
}