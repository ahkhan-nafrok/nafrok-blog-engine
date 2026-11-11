/**
 * Writes the rows a human should judge for one run (shortlist + two small samples) to a CSV.
 * The file is BLIND: it shows no model relevance and no score, so the reviewer is not anchored.
 *
 *   npm run review:export                          latest run
 *   npm run review:export -- --run=weekly-2026-W46 a specific run key
 *   npm run review:export -- --out=reviews/w46.csv --low=5 --missed=5 --reviewer=owner
 *
 * Open the CSV in Excel or Google Sheets, fill ONLY the verdict (yes / no / unsure), reason and note columns,
 * save as CSV, then run npm run review:import. Read-only: this script never writes to the database.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { buildCsv } from "@/engines/research/review/csv";
import { SAMPLE_DEFAULTS, buildReviewSet } from "@/engines/research/review/sample";
import { closeClient, getDb } from "@/lib/db/client";
import { collectionsFor } from "@/lib/db/collections";
import { MongoReviewStore } from "@/lib/db/review.repo";
import { coreEnvSchema, readEnv } from "@/lib/env";

const args = Object.fromEntries(
  process.argv.slice(2).flatMap((a) => {
    const m = /^--([^=]+)(?:=(.*))?$/.exec(a);
    return m ? [[m[1], m[2] ?? "true"]] : [];
  }),
) as Record<string, string>;
const num = (k: string, d: number) => (args[k] !== undefined && Number.isFinite(Number(args[k])) && Number(args[k]) >= 0 ? Math.floor(Number(args[k])) : d);

async function main(): Promise<void> {
  const { SITE_ID } = readEnv(coreEnvSchema);
  const reviewer = args["reviewer"] ?? "owner";
  const cols = collectionsFor(await getDb());
  const run = args["run"]
    ? await cols.researchRuns.findOne({ siteId: SITE_ID, runKey: args["run"] })
    : await cols.researchRuns.find({ siteId: SITE_ID }).sort({ startedAt: -1 }).limit(1).next();
  if (!run) throw new Error(args["run"] ? `No run with key "${args["run"]}"` : "No runs found");
  if (run.status !== "completed" && run.status !== "completed_with_errors") {
    console.log(`WARNING: run ${run.runKey} has status ${run.status}. Its shortlist may be incomplete; resume the run first if you can.`);
  }

  const topics = await cols.topics.find({ siteId: SITE_ID, researchRunId: run._id }).toArray();
  const items = buildReviewSet(topics, run.runKey, run.configVersions, {
    lowRelevance: num("low", SAMPLE_DEFAULTS.lowRelevance),
    missedCut: num("missed", SAMPLE_DEFAULTS.missedCut),
  });
  if (items.length === 0) throw new Error(`Run ${run.runKey} has no rows to review (0 topics). Pick a run that has topics: npm run review:export -- --run=<runKey>`);

  // Pre-fill earlier judgements so a half-finished review can be resumed.
  const earlier = (await new MongoReviewStore(cols.topicReviews, SITE_ID).listReviews({ runId: run._id })).filter((r) => r.reviewer === reviewer);
  const prefill = new Map(earlier.map((r) => [r.topicId, { verdict: r.verdict, reason: r.reason, note: r.note }]));

  const out = args["out"] ?? path.join("reviews", `${run.runKey}.csv`);
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(out, "﻿" + buildCsv(items, prefill), "utf8");

  const count = (s: string) => items.filter((i) => i.stratum === s).length;
  console.log(`Run ${run.runKey}  status=${run.status}`);
  console.log(`Wrote ${items.length} rows to ${out}: ${count("shortlist")} shortlist, ${count("low_relevance_sample")} low-relevance sample, ${count("missed_cut_sample")} missed-the-cut sample.`);
  if (prefill.size) console.log(`${prefill.size} row(s) already carry your earlier judgement.`);
  console.log("\nNext: fill the verdict column (yes / no / unsure) and, for a no, a reason:");
  console.log("  off_topic, wrong_audience, too_generic, too_competitive, duplicate_theme, other");
  console.log(`Then: npm run review:import -- --file=${out}`);
}

main()
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => closeClient());
