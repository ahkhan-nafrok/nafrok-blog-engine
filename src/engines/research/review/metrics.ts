import type { TopicReviewDoc } from "@/schemas";

/** Owner's acceptance target (status doc, M6): at least 70% of the shortlist is relevant. */
export const REVIEW_TARGET = 0.7;
/** Below this many judged rows a percentage is noise: one row can flip the result. */
export const MIN_JUDGED = 8;

export type Bucket = { judged: number; relevant: number; notRelevant: number; unsure: number; precision: number | null };

export type ShortlistVerdict = "not_enough_data" | "meets_target" | "below_target";

export type ReviewReport = {
  reviews: number;
  target: number;
  minJudged: number;
  shortlist: Bucket & { ci95: [number, number] | null; verdict: ShortlistVerdict };
  /** Shortlist precision split by Luna's relevance rating (key "5", "4", "3"). */
  byModelRelevance: Record<string, Bucket>;
  byIntent: Record<string, Bucket>;
  /** A topic counts under each of its source types. */
  bySourceKind: Record<string, Bucket>;
  /** Why shortlisted rows were judged not relevant. */
  notRelevantReasons: Record<string, number>;
  /** Topics Luna rated below the bar: how many were actually relevant (good topics thrown away). */
  lowRelevanceSample: Bucket;
  /** Measured topics that missed the cut: how many were actually relevant (ranking or cluster cap dropping good ones). */
  missedCutSample: Bucket;
};

const emptyBucket = (): Bucket => ({ judged: 0, relevant: 0, notRelevant: 0, unsure: 0, precision: null });

function add(b: Bucket, v: TopicReviewDoc["verdict"]): void {
  if (v === "relevant") b.relevant++;
  else if (v === "not_relevant") b.notRelevant++;
  else b.unsure++;
  b.judged = b.relevant + b.notRelevant;
  b.precision = b.judged > 0 ? b.relevant / b.judged : null;
}

/** Wilson score interval (95%). Honest about small samples, unlike a bare percentage. */
export function wilson95(successes: number, n: number): [number, number] | null {
  if (n <= 0) return null;
  const z = 1.96;
  const p = successes / n;
  const d = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / d;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
}

function group(rows: TopicReviewDoc[], keys: (r: TopicReviewDoc) => string[]): Record<string, Bucket> {
  const out: Record<string, Bucket> = {};
  for (const r of rows) for (const k of keys(r)) add((out[k] ??= emptyBucket()), r.verdict);
  return out;
}

export function buildReport(
  reviews: TopicReviewDoc[],
  opts: { target?: number; minJudged?: number } = {},
): ReviewReport {
  const target = opts.target ?? REVIEW_TARGET;
  const minJudged = opts.minJudged ?? MIN_JUDGED;
  const shortlistRows = reviews.filter((r) => r.stratum === "shortlist");
  const bucket = (rows: TopicReviewDoc[]) => {
    const b = emptyBucket();
    for (const r of rows) add(b, r.verdict);
    return b;
  };
  const sl = bucket(shortlistRows);
  const verdict: ShortlistVerdict =
    sl.judged < minJudged ? "not_enough_data" : (sl.precision ?? 0) >= target ? "meets_target" : "below_target";
  const reasons: Record<string, number> = {};
  for (const r of shortlistRows) if (r.verdict === "not_relevant") reasons[r.reason ?? "no_reason_given"] = (reasons[r.reason ?? "no_reason_given"] ?? 0) + 1;
  return {
    reviews: reviews.length,
    target,
    minJudged,
    shortlist: { ...sl, ci95: wilson95(sl.relevant, sl.judged), verdict },
    byModelRelevance: group(shortlistRows, (r) => [String(r.snapshot.relevance ?? "none")]),
    byIntent: group(shortlistRows, (r) => [r.snapshot.intent ?? "none"]),
    bySourceKind: group(shortlistRows, (r) => (r.snapshot.sourceKinds.length ? r.snapshot.sourceKinds : ["none"])),
    notRelevantReasons: reasons,
    lowRelevanceSample: bucket(reviews.filter((r) => r.stratum === "low_relevance_sample")),
    missedCutSample: bucket(reviews.filter((r) => r.stratum === "missed_cut_sample")),
  };
}

const pct = (n: number | null) => (n === null ? "n/a" : `${Math.round(n * 100)}%`);
const row = (name: string, b: Bucket) =>
  `  ${name.padEnd(22)} ${String(b.relevant).padStart(2)} relevant, ${String(b.notRelevant).padStart(2)} not, ${String(b.unsure).padStart(2)} unsure  (${pct(b.precision)})`;

export function formatReport(r: ReviewReport): string {
  const s = r.shortlist;
  const lines: string[] = [];
  lines.push(`Reviews stored: ${r.reviews}`);
  lines.push("");
  lines.push("=== SHORTLIST RELEVANCE ===");
  lines.push(`Judged ${s.judged} (${s.relevant} relevant, ${s.notRelevant} not relevant), ${s.unsure} unsure not counted`);
  if (s.precision !== null && s.ci95) {
    lines.push(`Relevant: ${pct(s.precision)}  (95% interval ${pct(s.ci95[0])} to ${pct(s.ci95[1])}, target ${pct(r.target)})`);
  }
  if (s.verdict === "not_enough_data") {
    lines.push(`Result: NOT ENOUGH DATA. Judge at least ${r.minJudged} shortlist rows (add more runs) before reading a percentage.`);
  } else if (s.verdict === "meets_target") {
    lines.push("Result: MEETS the target.");
    if (s.ci95 && s.ci95[0] < r.target) lines.push("  Note: the interval still reaches below the target; more reviewed runs would firm this up.");
  } else {
    lines.push("Result: BELOW the target. Do not tune weights yet; read the reasons and the breakdowns below first.");
  }
  if (Object.keys(r.byModelRelevance).length) {
    lines.push("", "By Luna relevance rating (shortlist):");
    for (const k of Object.keys(r.byModelRelevance).sort().reverse()) lines.push(row(`rating ${k}`, r.byModelRelevance[k] as Bucket));
  }
  if (Object.keys(r.byIntent).length) {
    lines.push("", "By intent (shortlist):");
    for (const k of Object.keys(r.byIntent).sort()) lines.push(row(k, r.byIntent[k] as Bucket));
  }
  if (Object.keys(r.bySourceKind).length) {
    lines.push("", "By source type (a topic counts under each of its source types):");
    for (const k of Object.keys(r.bySourceKind).sort()) lines.push(row(k, r.bySourceKind[k] as Bucket));
  }
  if (Object.keys(r.notRelevantReasons).length) {
    lines.push("", "Why rows were not relevant:");
    for (const [k, n] of Object.entries(r.notRelevantReasons).sort((a, b) => b[1] - a[1])) lines.push(`  ${k.padEnd(22)} ${n}`);
  }
  lines.push("", "=== WHAT THE SHORTLIST LEAVES OUT ===");
  lines.push(row("rated below the bar", r.lowRelevanceSample));
  lines.push("  (relevant here = Luna's low rating was probably wrong)");
  lines.push(row("measured, missed the cut", r.missedCutSample));
  lines.push("  (relevant here = ranking or the per-seed cap is dropping good topics)");
  return lines.join("\n");
}
