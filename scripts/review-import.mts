/**
 * Validates a filled-in review CSV and stores the judgements. Safe to repeat: the same file twice changes nothing.
 *
 *   npm run review:import -- --file=reviews/weekly-2026-W46.csv
 *   npm run review:import -- --file=reviews/weekly-2026-W46.csv --dry     check only, write nothing
 *   npm run review:import -- --file=... --reviewer=owner
 *
 * Bad rows are listed with their line number and skipped; good rows are still saved (exit code 1 if any row was bad).
 * Rows with an empty verdict are "not judged yet" and are skipped without error.
 */
import { readFileSync } from "node:fs";
import { clusterOf } from "@/engines/research/scoring/score";
import { parseReviewCsv } from "@/engines/research/review/csv";
import type { ReviewInput } from "@/engines/research/review/types";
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

async function main(): Promise<void> {
  const file = args["file"];
  if (!file) throw new Error("Usage: npm run review:import -- --file=reviews/<runKey>.csv [--dry] [--reviewer=owner]");
  const reviewer = args["reviewer"] ?? "owner";
  if (!/^[a-z0-9-]{1,40}$/.test(reviewer)) throw new Error("--reviewer must be lowercase letters, digits and hyphens");

  const parsed = parseReviewCsv(readFileSync(file, "utf8"));
  if (parsed.fileError) throw new Error(parsed.fileError);
  const errors = [...parsed.errors];

  const { SITE_ID } = readEnv(coreEnvSchema);
  const cols = collectionsFor(await getDb());
  const topics = await cols.topics.find({ siteId: SITE_ID, _id: { $in: parsed.rows.map((r) => r.topicId) } }).toArray();
  const topicById = new Map(topics.map((t) => [t._id, t]));
  const runs = await cols.researchRuns.find({ siteId: SITE_ID, _id: { $in: [...new Set(topics.map((t) => t.researchRunId))] } }).toArray();
  const runById = new Map(runs.map((r) => [r._id, r]));

  const inputs: ReviewInput[] = [];
  for (const row of parsed.rows) {
    const t = topicById.get(row.topicId);
    const run = t ? runById.get(t.researchRunId) : undefined;
    if (!t || !run) {
      errors.push({ line: row.line, message: `topic ${row.topicId} was not found for this site` });
      continue;
    }
    inputs.push({
      topicId: t._id,
      runId: run._id,
      runKey: run.runKey,
      reviewer,
      verdict: row.verdict,
      reason: row.reason,
      note: row.note,
      stratum: row.stratum,
      snapshot: {
        displayKeyword: t.displayKeyword,
        ...(t.relevance !== undefined ? { relevance: t.relevance } : {}),
        ...(t.intent ? { intent: t.intent } : {}),
        ...(t.score !== undefined ? { score: t.score } : {}),
        measured: t.competitionProxy !== undefined,
        cluster: clusterOf(t),
        sourceKinds: [...new Set(t.sources.map((s) => s.kind))],
        topicStatus: t.status,
        configVersions: run.configVersions,
      },
    });
  }

  console.log(`File ${file}: ${parsed.rows.length + parsed.errors.length + parsed.blank} data rows, ${inputs.length} valid, ${parsed.blank} not judged yet, ${errors.length} with problems.`);
  for (const e of errors.sort((a, b) => a.line - b.line)) console.log(`  line ${e.line}: ${e.message}`);

  if (args["dry"]) {
    console.log("\nDry run: nothing was written.");
  } else if (inputs.length > 0) {
    const c = await new MongoReviewStore(cols.topicReviews, SITE_ID).upsertReviews(inputs, new Date());
    console.log(`\nSaved: ${c.inserted} new, ${c.changed} changed, ${c.unchanged} unchanged.`);
    console.log("Next: npm run review:report");
  }
  if (errors.length > 0) process.exitCode = 1;
}

main()
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => closeClient());
