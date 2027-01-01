import type { Signal } from "./signals";
import type { TopicDoc } from "@/schemas";
import type { Engine1Config } from "@/schemas/config";

/** A topic needs at least this relevance (1 to 5) to be shortlisted, whatever its score. Hard rule, not a weight. */
export const MIN_SHORTLIST_RELEVANCE = 4;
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

/** Evaluate the query itself. Generated angles can make weak queries sound useful. */
export function buyerTask(keyword: string): string | undefined {
  if (/\b(mismatch|duplicat(?:e|es|ed)|oversell(?:ing)?|missed|missing|errors?|failed|failures?|wrong|discrepanc(?:y|ies)|returns?)\b/i.test(keyword)) return "Fix an operational problem";
  if (/\b(sync(?:ing)?|migrat(?:e|ing|ion)|integrat(?:e|ing|ion)|automat(?:e|ing|ion)|reconcil(?:e|ing|iation)|implement(?:ing|ation)?|track(?:ing)?|approvals?|follow[ -]?up)\b/i.test(keyword)) return "Implement a workflow";
  if (/\b(costs?|pricing|quotes?|budget|vs|versus|compar(?:e|ison)|replac(?:e|ing)|switch(?:ing)?|alternatives?)\b/i.test(keyword)) return "Compare options or costs";
  return undefined;
}

/** Ignore expired and old year-specific searches before spending evidence credits. */
export function currentQuery(t: Pick<TopicDoc, "displayKeyword" | "expiresAt">, now: Date): boolean {
  if (t.expiresAt && t.expiresAt <= now) return false;
  const years = t.displayKeyword.match(/\b20[0-9]{2}\b/g);
  if (!years) return true;
  const year = new Date(now.getTime() + 330 * 60_000).getUTCFullYear();
  return years.some(y => Number(y) === year || Number(y) === year + 1);
}

/**
 * Step A8. Pure and explainable: every factor is 0 to 1, weighted to 0 to 100, with a plain-language reason.
 * `assumeCompetition` is used only to rank candidates for SERP evidence before their real SERP exists.
 */
export function scoreTopic(t: Scorable, cfg: ScoringConfig, opts: { assumeCompetition?: number; signal?: Signal | undefined } = {}): ScoreResult {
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
  let evidenceStrength = Math.min(kinds.size, cfg.evidenceSourceCap) / cfg.evidenceSourceCap;
  reasons.push(`${kinds.size} source type(s): ${[...kinds].join(", ")}`);

  // Keep the five-factor contract. A signal can use only spare evidence points.
  const signal = opts.signal;
  if (cfg.suggestionPoints > 0 && signal && signal.seeds > 0 && t.allowTermMatch && (t.relevance ?? 0) >= 4 && isShortlistable(t) && w.evidenceStrength > 0) {
    const rising = signal.previous !== undefined && signal.seeds >= 2 && signal.seeds > signal.previous;
    const bonus = Math.min(w.evidenceStrength * (1 - evidenceStrength), cfg.suggestionPoints * (rising ? 1 : signal.seeds >= 2 ? 2 / 3 : 1 / 3));
    evidenceStrength = Math.min(1, evidenceStrength + bonus / w.evidenceStrength);
    if (rising) reasons.push("Rising across the same weekly Google suggestion panel. This measures visibility, not traffic.");
    const prior = signal.previous === undefined ? "no comparable week" : signal.previous + " last week";
    reasons.push("Fresh Google suggestions across " + signal.seeds + " seed(s), " + prior + ". Evidence +" + round(bonus) + " points. Search volume unknown.");
  }

  let competition = 0;
  if (opts.assumeCompetition !== undefined) {
    competition = opts.assumeCompetition;
  } else if (t.competitionProxy) {
    competition = t.competitionProxy.value;
    reasons.push(`${t.competitionProxy.heavyDomainCount} heavy domain(s) in the top results (proxy, not measured difficulty)`);
  } else reasons.push("Competition not measured (no SERP evidence): counts as 0 and ranks after measured topics");

  const priorities = t.sources.flatMap((s) => (s.priority ? [s.priority] : []));
  const priority = priorities.length ? Math.max(...priorities) / 5 : NEUTRAL_BUSINESS_VALUE;
  const task = buyerTask(t.displayKeyword);
  // Reserve one third of business value for the actual task, independent of seed priority.
  const business = (2 * priority + (task && t.allowTermMatch ? 1 : 0)) / 3;
  reasons.push(priorities.length ? `Seed priority ${Math.max(...priorities)} of 5` : `No seed priority: neutral ${NEUTRAL_BUSINESS_VALUE}`);
  reasons.push(task && t.allowTermMatch ? task + " with a matching service term" : "No explicit buyer task with a service match");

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

/** Give independent seeds a first look, then spend the rest on the highest scores.
 * Apply the measurement filter last so a retry does not expand the search budget. */
export function evidenceTargets(items: ShortlistItem[], limit: number): string[] {
  const ranked = rankByScore(items);
  const first = new Map<string, ShortlistItem>();
  for (const item of ranked) {
    if (first.size >= Math.floor(limit / 2)) break;
    if (!first.has(item.cluster)) first.set(item.cluster, item);
  }
  return [...first.values(), ...ranked.filter(item => first.get(item.cluster) !== item)]
    .slice(0, limit).filter(item => !item.measured).map(item => item.id);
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
