import type { TopicDoc } from "@/schemas";
import type { Engine1Config } from "@/schemas/config";

/** A topic needs at least this relevance (1 to 5) to be shortlisted, whatever its score. Hard rule, not a weight. */
export const MIN_SHORTLIST_RELEVANCE = 3;
/** Business value for a keyword that carries no seed priority (competitor and feed candidates). */
const NEUTRAL_BUSINESS_VALUE = 0.3;
/** At most this many shortlisted topics may come from the same seed phrase (keeps one theme from filling the list). */
export const MAX_PER_CLUSTER = 2;

type ScoreFactor = TopicDoc["scoreBreakdown"][number];
export type ScoringConfig = Engine1Config["thresholds"]["scoring"];
export type Scorable = Pick<
  TopicDoc,
  "relevance" | "intent" | "allowTermMatch" | "sources" | "competitionProxy" | "displayKeyword"
>;
export type ScoreResult = { score: number; breakdown: ScoreFactor[]; reasons: string[] };

const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

/**
 * Step A8. Pure and explainable: every factor is 0 to 1, weighted to 0 to 100, with a plain-language reason.
 * `assumeCompetition` is used only to rank candidates for SERP evidence before their real SERP exists.
 */
export function scoreTopic(t: Scorable, cfg: ScoringConfig, opts: { assumeCompetition?: number } = {}): ScoreResult {
  const w = cfg.weights;
  const reasons: string[] = [];

  // Relevance: Luna's 1 to 5, halved when no service allow term matched.
  let relevance = t.relevance ? (t.relevance - 1) / 4 : 0;
  reasons.push(t.relevance ? `Relevance ${t.relevance} of 5` : "Not labelled: relevance counts as 0");
  if (t.relevance && t.allowTermMatch !== true) {
    relevance *= cfg.noAllowTermMultiplier;
    reasons.push(`No service term matched, so relevance is multiplied by ${cfg.noAllowTermMultiplier}`);
  } else if (t.allowTermMatch) reasons.push("Matches a NAFROK service term");

  const intentFit = t.intent ? (cfg.intentPreference[t.intent] ?? 0.5) : 0.5;
  reasons.push(t.intent ? `Intent "${t.intent}" is preferred at ${intentFit}` : "Intent unknown: neutral 0.5");

  const kinds = new Set(t.sources.map((s) => s.kind));
  const evidenceStrength = Math.min(kinds.size, cfg.evidenceSourceCap) / cfg.evidenceSourceCap;
  reasons.push(`${kinds.size} independent source type(s): ${[...kinds].join(", ")}`);

  let competition = 0;
  if (t.competitionProxy) {
    competition = t.competitionProxy.value;
    reasons.push(`${t.competitionProxy.heavyDomainCount} heavy domain(s) in the top results (proxy, not measured difficulty)`);
  } else if (opts.assumeCompetition !== undefined) {
    competition = opts.assumeCompetition;
  } else reasons.push("Competition not measured (no SERP evidence): counts as 0 and ranks after measured topics");

  const priorities = t.sources.flatMap((s) => (s.priority ? [s.priority] : []));
  const business = priorities.length ? Math.max(...priorities) / 5 : NEUTRAL_BUSINESS_VALUE;
  reasons.push(priorities.length ? `Seed priority ${Math.max(...priorities)} of 5` : `No seed priority: neutral ${NEUTRAL_BUSINESS_VALUE}`);

  const factor = (name: ScoreFactor["factor"], weight: number, value: number): ScoreFactor => ({
    factor: name,
    weight,
    value: round(value, 3),
    points: round(weight * value),
  });
  const breakdown = [
    factor("relevance", w.relevance, relevance),
    factor("intentFit", w.intentFit, intentFit),
    factor("evidenceStrength", w.evidenceStrength, evidenceStrength),
    factor("competitionProxy", w.competitionProxy, competition),
    factor("businessValue", w.businessValue, business),
  ];
  const score = Math.min(100, round(breakdown.reduce((s, f) => s + f.points, 0)));
  return { score, breakdown, reasons };
}

/** Hard rules that no score can override. */
export function isShortlistable(t: Pick<TopicDoc, "relevance" | "intent">): boolean {
  return (t.relevance ?? 0) >= MIN_SHORTLIST_RELEVANCE && t.intent !== "navigational";
}

/** Highest score first; ties by relevance, then keyword, so the shortlist is deterministic. */
export function rankByScore<T extends { score: number; relevance?: number | undefined; displayKeyword: string }>(items: T[]): T[] {
  return [...items].sort(
    (a, b) => b.score - a.score || (b.relevance ?? 0) - (a.relevance ?? 0) || a.displayKeyword.localeCompare(b.displayKeyword),
  );
}

/** Theme a topic belongs to: the seed phrase it grew from, or its own id when it came from a competitor, feed or import. */
export function clusterOf(t: Pick<TopicDoc, "_id" | "sources">): string {
  const seed = t.sources.find((s) => s.seedPhrase)?.seedPhrase;
  return seed ? seed.toLowerCase().replace(/\s+/g, " ").trim() : t._id;
}

export type ShortlistItem = {
  id: string;
  score: number;
  relevance?: number | undefined;
  displayKeyword: string;
  /** true when the topic has real SERP evidence (a competition proxy). */
  measured: boolean;
  cluster: string;
};

/**
 * Step A9 selection: measured topics first (by score), unmeasured topics only fill the remaining slots,
 * and no cluster may take more than `maxPerCluster` slots. Deterministic. Returns topic ids.
 */
export function selectShortlist(items: ShortlistItem[], size: number, maxPerCluster: number = MAX_PER_CLUSTER): string[] {
  const ordered = [...rankByScore(items.filter((i) => i.measured)), ...rankByScore(items.filter((i) => !i.measured))];
  const perCluster = new Map<string, number>();
  const out: string[] = [];
  for (const item of ordered) {
    if (out.length >= size) break;
    const used = perCluster.get(item.cluster) ?? 0;
    if (used >= maxPerCluster) continue;
    perCluster.set(item.cluster, used + 1);
    out.push(item.id);
  }
  return out;
}
