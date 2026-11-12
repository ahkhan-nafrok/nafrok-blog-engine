/**
 * Local Phase A runner: the SAME pipeline the weekly Inngest function runs, executed here so you can watch it.
 *
 *   npm run research:run -- --seeds=3 --evidence=6 --shortlist=4
 *   npm run research:run -- --runKey=manual-20261106-a            (re-run / resume a specific run)
 *   npm run research:run -- --gsc=queries.csv --notes=ideas.txt   (optional imports)
 *
 * Defaults are small (3 seeds, evidence 12, shortlist 8) so a first test costs few credits.
 * It does NOT unpause the engine. If paused: npm run settings:set -- engine1Paused=false (and back to true afterwards).
 */
import { readFileSync } from "node:fs";
import { runPhaseA } from "@/engines/research/phase-a/run";
import { loadEngine1Config } from "@/lib/config/engine-1";
import { closeClient, getDb } from "@/lib/db/client";
import { collectionsFor } from "@/lib/db/collections";
import { makeResearchDeps } from "@/lib/research-deps";
import { parseKeywordList, parseSearchConsoleCsv } from "@/tools/import/search-console";
import type { RawCandidate } from "@/tools/registry/types";

const args = Object.fromEntries(
  process.argv.slice(2).flatMap((a) => {
    const m = /^--([^=]+)(?:=(.*))?$/.exec(a);
    return m ? [[m[1], m[2] ?? "true"]] : [];
  }),
) as Record<string, string>;

const num = (k: string, d: number) => (args[k] !== undefined && Number.isFinite(Number(args[k])) ? Number(args[k]) : d);

async function main(): Promise<void> {
  const cfg = loadEngine1Config();
  const siteId = cfg.site.siteId;
  const runKey = args["runKey"] ?? `manual-${new Date().toISOString().replace(/[-:T]/g, "").slice(0, 12)}`;
  const extra: RawCandidate[] = [];
  if (args["gsc"]) extra.push(...parseSearchConsoleCsv(readFileSync(args["gsc"], "utf8"), { fileName: args["gsc"] }).candidates);
  if (args["notes"]) extra.push(...parseKeywordList(readFileSync(args["notes"], "utf8"), { fileName: args["notes"] }).candidates);

  console.log(`Run key: ${runKey}  (same key = resume/idempotent, new key = fresh run; cached SERP answers cost 0 credits)`);
  const t0 = Date.now();
  const result = await runPhaseA(
    makeResearchDeps,
    {
      run: async (name, fn) => {
        const s = Date.now();
        const r = await fn();
        console.log(`  step ${name} (${((Date.now() - s) / 1000).toFixed(1)}s)`);
        return JSON.parse(JSON.stringify(r ?? null)) as never;
      },
      sleep: async (name, ms) => {
        console.log(`  sleep ${name} ${(ms / 1000).toFixed(0)}s`);
        await new Promise((r) => setTimeout(r, ms));
      },
    },
    { runKey, trigger: "manual", maxSeeds: num("seeds", 3), evidenceTopN: num("evidence", 12), shortlistSize: num("shortlist", 8), extraCandidates: extra },
  );
  console.log(`\nResult: ${JSON.stringify(result)}  (${((Date.now() - t0) / 1000).toFixed(0)}s)`);

  if (result.outcome === "skipped") {
    if (result.reason === "paused") console.log("Engine is paused. Run: npm run settings:set -- engine1Paused=false   (set it back to true afterwards)");
    else console.log(`Spend cap blocks new runs (${result.detail ?? ""}). Raise it: npm run settings:set -- monthlySpendCapUsd=5`);
    return;
  }

  const cols = collectionsFor(await getDb());
  const run = await cols.researchRuns.findOne({ _id: result.runId });
  if (!run) throw new Error("run document missing");
  console.log("\n=== RUN ===");
  console.log(JSON.stringify({ status: run.status, counts: run.counts, serpCallsUsed: run.serpCallsUsed, serpCallsByTier: run.serpCallsByTier, modelCalls: run.modelCalls, inputTokens: run.inputTokens, outputTokens: run.outputTokens, estimatedCostUsd: run.estimatedCostUsd, errors: run.errors.map((e) => `${e.step}: ${e.message}`) }, null, 2));

  const topics = await cols.topics.find({ siteId, researchRunId: result.runId }).toArray();
  const shortlist = topics.filter((t) => t.status === "shortlisted").sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  console.log(`\n=== SHORTLIST (${shortlist.length}) ===`);
  for (const t of shortlist) {
    console.log(`${String(t.score ?? "-").padStart(5)}  rel ${t.relevance ?? "-"}  ${t.intent ?? "-"}  ${t.displayKeyword}`);
    for (const r of t.scoreReasons) console.log(`         - ${r}`);
  }

  // Integrity checks: the "everything works together" verdict.
  // A run whose candidates were ALL duplicates legitimately stores no topics, so that is not a failure.
  const passedScreenings = await cols.screenings.countDocuments({ siteId, runId: result.runId, passed: true });
  const checks: Array<[string, boolean]> = [
    ["run finished (not running/failed)", run.status !== "running" && run.status !== "failed"],
    ["topics stored (or every candidate was a duplicate)", topics.length > 0 || passedScreenings === 0],
    ["every labelled topic has intent + relevance", topics.filter((t) => t.relevance !== undefined).every((t) => t.intent !== undefined)],
    ["no topic stuck without a label (label_failed counted separately)", topics.every((t) => t.status === "label_failed" || t.relevance !== undefined || t.status === "expired")],
    ["shortlist rows have score + reasons", shortlist.every((t) => t.score !== undefined && t.scoreReasons.length > 0)],
    ["shortlist respects hard rule (relevance>=3, not navigational)", shortlist.every((t) => (t.relevance ?? 0) >= 3 && t.intent !== "navigational")],
    ["screenings recorded", (await cols.screenings.countDocuments({ siteId, runId: result.runId })) > 0],
    ["run credits equal searchLogs credits", run.serpCallsUsed === (await cols.searchLogs.countDocuments({ siteId, runId: result.runId, creditsCounted: 1 }))],
    ["run model calls equal usageLogs rows", run.modelCalls === (await cols.usageLogs.countDocuments({ runId: result.runId, status: { $ne: "refused_oversize" } }))],
  ];
  console.log("\n=== INTEGRITY ===");
  for (const [name, ok] of checks) console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
  const failedLabels = topics.filter((t) => t.status === "label_failed").length;
  if (failedLabels) console.log(`note: ${failedLabels} topics are label_failed (they are retried by the next run)`);
  console.log(`\nPhase A ready? ${checks.every(([, ok]) => ok) ? "YES - all checks pass" : "NO - see FAIL lines"}`);
  console.log("Still worth doing: compare serpCallsUsed with the Bright Data dashboard (npm run serp:reconcile), and verify Azure prices (set pricing.verified=true).");
}

main()
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => closeClient());
