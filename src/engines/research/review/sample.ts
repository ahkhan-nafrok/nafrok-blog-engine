import type { TopicDoc } from "@/schemas";
import { MIN_SHORTLIST_RELEVANCE, clusterOf, isShortlistable } from "../scoring/score";
import type { ReviewItem } from "./types";

/** Fixed sample sizes: the reviewer's effort stays constant however many topics a run produces. */
export const SAMPLE_DEFAULTS = { lowRelevance: 5, missedCut: 5 } as const;

/** 32-bit FNV-1a. Deterministic, dependency-free, good enough to spread a sample. */
export function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** Same topics + same run key always give the same sample, so a re-export shows the same rows. */
function pick<T extends { _id: string }>(rows: T[], runKey: string, n: number): T[] {
  return rows
    .map((t) => ({ t, h: fnv1a(`${runKey}:${t._id}`) }))
    .sort((a, b) => a.h - b.h || a.t._id.localeCompare(b.t._id))
    .slice(0, Math.max(0, n))
    .map((x) => x.t);
}

function toItem(t: TopicDoc, stratum: ReviewItem["stratum"], configVersions: Record<string, number>): ReviewItem {
  const domains = t.evidence.find((e) => e.kind === "serp_top_domains");
  return {
    topicId: t._id,
    runId: t.researchRunId,
    stratum,
    keyword: t.displayKeyword,
    angle: t.angle ?? "",
    intent: t.intent ?? "",
    topDomains: domains ? String(domains.value) : "",
    snapshot: {
      displayKeyword: t.displayKeyword,
      ...(t.relevance !== undefined ? { relevance: t.relevance } : {}),
      ...(t.intent ? { intent: t.intent } : {}),
      ...(t.score !== undefined ? { score: t.score } : {}),
      measured: t.competitionProxy !== undefined,
      cluster: clusterOf(t),
      sourceKinds: [...new Set(t.sources.map((s) => s.kind))],
      topicStatus: t.status,
      configVersions,
    },
  };
}

/**
 * The rows a human should judge for one run:
 *  - every shortlisted topic (the thing we are measuring),
 *  - a small sample Luna rated below the shortlist bar (are good topics being thrown away?),
 *  - a small sample of measured, shortlistable topics that missed the cut (is the ranking dropping good ones?).
 */
export function buildReviewSet(
  topics: TopicDoc[],
  runKey: string,
  configVersions: Record<string, number>,
  opts: { lowRelevance?: number; missedCut?: number } = {},
): ReviewItem[] {
  const shortlist = topics
    .filter((t) => t.status === "shortlisted")
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || a._id.localeCompare(b._id));
  const low = topics.filter((t) => t.status === "candidate" && t.relevance !== undefined && t.relevance < MIN_SHORTLIST_RELEVANCE);
  const missed = topics.filter((t) => t.status === "candidate" && isShortlistable(t) && t.competitionProxy !== undefined);
  return [
    ...shortlist.map((t) => toItem(t, "shortlist", configVersions)),
    ...pick(low, runKey, opts.lowRelevance ?? SAMPLE_DEFAULTS.lowRelevance).map((t) => toItem(t, "low_relevance_sample", configVersions)),
    ...pick(missed, runKey, opts.missedCut ?? SAMPLE_DEFAULTS.missedCut).map((t) => toItem(t, "missed_cut_sample", configVersions)),
  ];
}
