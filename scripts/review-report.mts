/**
 * Relevance report over the stored human judgements. Read-only.
 *
 *   npm run review:report                           all runs
 *   npm run review:report -- --run=weekly-2026-W46  one run
 *   npm run review:report -- --reviewer=owner       one reviewer (default: all)
 *
 * It states a result only when enough rows were judged (see MIN_JUDGED) and never changes any setting:
 * tuning weights, deny terms or heavy domains stays a human decision.
 */
import { MIN_JUDGED, REVIEW_TARGET, buildReport, formatReport } from "@/engines/research/review/metrics";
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
  const { SITE_ID } = readEnv(coreEnvSchema);
  const cols = collectionsFor(await getDb());
  let runId: string | undefined;
  if (args["run"]) {
    const run = await cols.researchRuns.findOne({ siteId: SITE_ID, runKey: args["run"] });
    if (!run) throw new Error(`No run with key "${args["run"]}"`);
    runId = run._id;
  }
  const all = await new MongoReviewStore(cols.topicReviews, SITE_ID).listReviews(runId ? { runId } : {});
  const reviews = args["reviewer"] ? all.filter((r) => r.reviewer === args["reviewer"]) : all;
  if (reviews.length === 0) {
    console.log("No reviews stored yet. Run: npm run review:export, fill the CSV, then npm run review:import -- --file=...");
    return;
  }
  console.log(formatReport(buildReport(reviews, { target: REVIEW_TARGET, minJudged: MIN_JUDGED })));
}

main()
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => closeClient());
