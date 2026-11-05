/**
 * Pilot step 3 (file 03a, section 7): a small live run through the REAL gateway (cache, caps, retry, logging).
 *
 *   npm run serp:mini-run                  prints the plan, spends nothing
 *   npm run serp:mini-run -- --yes         pass 1: live calls (costs up to N credits), pass 2: same queries, must be cache hits
 *   npm run serp:mini-run -- --yes --limit=5
 *
 * Before: read the Bright Data credit counter. After: read it again and run `npm run serp:reconcile`.
 * Pass criteria: at least 90% of pass-1 queries return results, pass 2 costs 0 credits, app count equals dashboard change.
 */
import { loadEngine1Config } from "@/lib/config/engine-1";
import { closeClient } from "@/lib/db/client";
import { createSerpGateway } from "@/lib/db/serp";
import type { BatchEntry, BatchItem } from "@/tools/serp";

const args = process.argv.slice(2);
const go = args.includes("--yes");
const limitArg = args.find((a) => a.startsWith("--limit="));
const limit = limitArg ? Number(limitArg.slice("--limit=".length)) : 10;
if (!Number.isInteger(limit) || limit < 1 || limit > 25) throw new Error("--limit must be an integer from 1 to 25");

function describe(e: BatchEntry): string {
  if (!e.response) return `ERROR  ${e.error}`;
  const r = e.response;
  const google = r.organicResults.filter((o) => /(^|\.)google\./.test(new URL(o.url).hostname)).length;
  return (
    `${e.fromCache ? "CACHE " : "LIVE  "} organic=${r.organicResults.length} related=${r.relatedSearches.length} ` +
    `paa=${r.peopleAlsoAsk.length} features=${r.features.length} googleLinks=${google}`
  );
}

async function main(): Promise<void> {
  const cfg = loadEngine1Config();
  const queries = cfg.seeds.seeds.slice(0, limit).map((s) => s.phrase);
  console.log(`Plan: ${queries.length} seed queries, tier p1_seed, country ${cfg.site.country}, language ${cfg.site.language}`);
  if (!go) {
    queries.forEach((q) => console.log(`  - ${q}`));
    console.log(`\nNothing was sent. Add --yes to spend up to ${queries.length} credits.`);
    return;
  }

  const { gateway, store } = await createSerpGateway();
  const stamp = new Date().toISOString().replace(/[^0-9]/g, "").slice(0, 14);
  const items: BatchItem[] = queries.map((query) => ({ query, tier: "p1_seed", ttlKind: "seed" }));

  const before = await store.report();
  console.log(`\nApp counter before: week=${before.week} month=${before.month}`);

  const runA = `mini-${stamp}-a`;
  console.log(`\nPass 1 (live), budget id ${runA}`);
  const a = await gateway.runBatch(runA, items);
  a.entries.forEach((e) => console.log(`  ${describe(e)}  | ${e.query}`));
  const usedA = await store.creditsUsed({ runId: runA });

  const runB = `mini-${stamp}-b`;
  console.log(`\nPass 2 (same queries, must be cache hits), budget id ${runB}`);
  const b = await gateway.runBatch(runB, items);
  b.entries.forEach((e) => console.log(`  ${describe(e)}  | ${e.query}`));
  const usedB = await store.creditsUsed({ runId: runB });

  const parsedOk = a.entries.filter((e) => e.response && e.response.organicResults.length > 0).length;
  const rate = Math.round((parsedOk / a.entries.length) * 100);
  const allCached = b.entries.every((e) => e.fromCache);
  const after = await store.report();
  console.log("\nSummary");
  console.log(`  pass 1: ${parsedOk}/${a.entries.length} parsed with results (${rate}%), credits counted ${usedA}${a.stoppedBy ? `, STOPPED by ${a.stoppedBy}` : ""}`);
  console.log(`  pass 2: all cache hits = ${allCached}, credits counted ${usedB}`);
  console.log(`  app counter after: week=${after.week} month=${after.month} (change ${after.month - before.month})`);
  console.log(`  verdict: ${rate >= 90 && allCached && usedB === 0 ? "PASS" : "CHECK THE LINES ABOVE"}`);
  console.log("  Now compare 'change' with the Bright Data dashboard credit counter, and run: npm run serp:reconcile");
}

main()
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => closeClient());
