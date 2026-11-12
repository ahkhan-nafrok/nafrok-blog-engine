/**
 * Read-only verification of ONE research run: the same integrity checks `research:run` prints, but for ANY run,
 * including one started by the Inngest dev server or Inngest Cloud.
 *
 *   npm run research:verify                       latest run
 *   npm run research:verify -- --run=<runKey>     a specific run
 *
 * It never writes to the database. Exit code 1 when any check fails.
 */
import { MAX_PER_CLUSTER, clusterOf } from "@/engines/research/scoring/score";
import { closeClient, getDb } from "@/lib/db/client";
import { collectionsFor } from "@/lib/db/collections";
import { coreEnvSchema, readEnv } from "@/lib/env";

const args = Object.fromEntries(
  process.argv.slice(2).flatMap((a) => {
    const m = /^--([^=]+)(?:=(.*))?$/.exec(a);
    return m ? [[m[1], m[2] ?? "true"]] : [];
  }),
) as Record<string, string>;

/** A run that says "running" for longer than this was probably killed (time limit, crash): it needs a resume. */
const STALE_RUNNING_MS = 15 * 60_000;
const RESUMABLE = new Set(["partial_serp_failure", "stopped_paused", "stopped_spend_cap", "stopped_serp_cap", "rate_limited", "failed"]);

async function main(): Promise<void> {
  const { SITE_ID: siteId } = readEnv(coreEnvSchema);
  const cols = collectionsFor(await getDb());
  const run = args["run"]
    ? await cols.researchRuns.findOne({ siteId, runKey: args["run"] })
    : await cols.researchRuns.find({ siteId }).sort({ startedAt: -1 }).limit(1).next();
  if (!run) throw new Error(args["run"] ? `No run with key "${args["run"]}"` : "No runs found");
  const runId = run._id;

  const [topics, screened, passedScreenings, searchCredits, modelRows, staleRunning] = await Promise.all([
    cols.topics.find({ siteId, researchRunId: runId }).toArray(),
    cols.screenings.countDocuments({ siteId, runId }),
    cols.screenings.countDocuments({ siteId, runId, passed: true }),
    cols.searchLogs.countDocuments({ siteId, runId, creditsCounted: 1 }),
    cols.usageLogs.countDocuments({ siteId, runId, status: { $ne: "refused_oversize" } }),
    cols.researchRuns
      .find({ siteId, status: "running", startedAt: { $lt: new Date(Date.now() - STALE_RUNNING_MS) } })
      .toArray(),
  ]);
  const shortlist = topics.filter((t) => t.status === "shortlisted").sort((a, b) => (b.score ?? 0) - (a.score ?? 0));

  console.log(`Run ${run.runKey}  status=${run.status}  trigger=${run.trigger}`);
  console.log(
    run.endedAt
      ? `Elapsed ${Math.round((run.endedAt.getTime() - run.startedAt.getTime()) / 1000)}s from first start to last end`
      : "No end time yet (still running, or killed before it finished)",
  );
  console.log(`Credits ${run.serpCallsUsed} by tier ${JSON.stringify(run.serpCallsByTier)}`);
  console.log(`Model calls ${run.modelCalls}, tokens in ${run.inputTokens} / out ${run.outputTokens}, est. cost $${run.estimatedCostUsd.toFixed(4)}`);
  console.log(`Counts ${JSON.stringify(run.counts)}`);
  if (run.errors.length) {
    console.log("Run errors:");
    for (const e of run.errors) console.log(`  ${e.at.toISOString()}  ${e.step}: ${e.message}`);
  }
  if (RESUMABLE.has(run.status)) console.log(`NOTE: status ${run.status} is resumable. Send the SAME runKey again once the cause is fixed.`);

  const perCluster = new Map<string, number>();
  for (const t of shortlist) perCluster.set(clusterOf(t), (perCluster.get(clusterOf(t)) ?? 0) + 1);
  console.log(`\n=== SHORTLIST (${shortlist.length}, ${shortlist.filter((t) => t.competitionProxy !== undefined).length} measured) ===`);
  for (const t of shortlist) {
    console.log(`${String(t.score ?? "-").padStart(5)}  rel ${t.relevance ?? "-"}  ${t.competitionProxy ? "measured  " : "UNMEASURED"}  ${t.displayKeyword}`);
    console.log(`         cluster: ${clusterOf(t)}`);
  }

  const failures: string[] = [];
  const check = (name: string, ok: boolean) => {
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
    if (!ok) failures.push(name);
  };
  console.log("\n=== INTEGRITY ===");
  check("run finished (not running or failed)", run.status !== "running" && run.status !== "failed");
  check("no run of this site is stuck in 'running' for over 15 minutes", staleRunning.length === 0);
  check("topics stored (or every candidate was a duplicate)", topics.length > 0 || passedScreenings === 0);
  check("every labelled topic has intent + relevance", topics.filter((t) => t.relevance !== undefined).every((t) => t.intent !== undefined));
  check(
    "no topic stuck without a label (label_failed counted separately)",
    topics.every((t) => t.status === "label_failed" || t.relevance !== undefined || t.status === "expired"),
  );
  check("shortlist rows have score + reasons", shortlist.every((t) => t.score !== undefined && t.scoreReasons.length > 0));
  check("shortlist respects hard rule (relevance>=3, not navigational)", shortlist.every((t) => (t.relevance ?? 0) >= 3 && t.intent !== "navigational"));
  check(`no seed theme has more than ${MAX_PER_CLUSTER} shortlisted topics`, [...perCluster.values()].every((n) => n <= MAX_PER_CLUSTER));
  check("screenings recorded", screened > 0);
  check("run credits equal searchLogs credits", run.serpCallsUsed === searchCredits);
  check("run model calls equal usageLogs rows", run.modelCalls === modelRows);

  if (staleRunning.length) {
    console.log("\nStuck runs (resume them by sending their runKey again):");
    for (const r of staleRunning) console.log(`  ${r.runKey}  started ${r.startedAt.toISOString()}`);
  }
  const unlabelled = topics.filter((t) => t.status === "label_failed").length;
  if (unlabelled) console.log(`\nnote: ${unlabelled} topic(s) are label_failed; the next run labels them again.`);
  console.log(`\nRun verified? ${failures.length === 0 ? "YES - all checks pass" : `NO - ${failures.length} check(s) failed`}`);
  if (failures.length) process.exitCode = 1;
}

main()
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => closeClient());
