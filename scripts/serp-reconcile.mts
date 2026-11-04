/**
 * Prints SERP usage as the APP counted it. Compare with the Bright Data dashboard credit counter.
 *   npm run serp:reconcile
 * A difference means failed or retried requests are billed differently from how we count them
 * (we count every live attempt, including failed ones).
 */
import { closeClient, getDb } from "@/lib/db/client";
import { collectionsFor } from "@/lib/db/collections";
import { MongoSerpStore } from "@/lib/db/serp.repo";
import { coreEnvSchema, readEnv } from "@/lib/env";

async function main(): Promise<void> {
  const { SITE_ID } = readEnv(coreEnvSchema);
  const store = new MongoSerpStore(collectionsFor(await getDb()), SITE_ID);
  const r = await store.report();
  const hitRate = r.monthAttempts === 0 ? 0 : Math.round((r.monthCacheHits / r.monthAttempts) * 100);
  console.log(`SERP usage counted by the app, site "${SITE_ID}" (UTC periods)`);
  console.log(`  today:        ${r.today}`);
  console.log(`  this week:    ${r.week}`);
  console.log(`  this month:   ${r.month}   <- compare with the dashboard credit counter`);
  console.log(`  cache hit rate this month: ${hitRate}% (${r.monthCacheHits} of ${r.monthAttempts} lookups)`);
  console.log("Last failed attempts (newest first):");
  if (r.recentFailures.length === 0) console.log("  none");
  for (const f of r.recentFailures) {
    console.log(
      `  ${f.startedAt.toISOString()} ${f.outcome} outer=${String(f.outerStatus)} inner=${String(f.innerStatus)} ` +
        `x-brd-error="${String(f.errorHeader)}" code="${String(f.errorCode)}" query="${f.query}"`,
    );
  }
}

main()
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => closeClient());