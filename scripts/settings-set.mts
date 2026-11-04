/**
 * Change runtime settings (pause switch and caps) in the database, with a before/after printout.
 *
 *   npm run settings:set -- weeklySerpCallCap=300 monthlySerpCallCap=2000
 *   npm run settings:set -- engine1Paused=false
 *   npm run settings:set -- monthlySpendCapUsd=null --dry-run
 *
 * Only the keys in SETTABLE_KEYS are accepted. `null` means "not set" (the engine treats it as ZERO).
 */
import { closeClient, getDb } from "@/lib/db/client";
import { collectionsFor } from "@/lib/db/collections";
import { coreEnvSchema, readEnv } from "@/lib/env";
import {
  SETTABLE_KEYS,
  applySettingsChanges,
  getRuntimeSettings,
  parseSettingsArgs,
  updateRuntimeSettings,
} from "@/lib/db/settings";

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const changes = parseSettingsArgs(args.filter((a) => a !== "--dry-run"));
  const { SITE_ID } = readEnv(coreEnvSchema);
  const col = collectionsFor(await getDb()).config;

  let before;
  let after;
  if (dryRun) {
    before = await getRuntimeSettings(col, SITE_ID);
    after = applySettingsChanges(before, changes, "settings:set (dry run)");
  } else {
    ({ before, after } = await updateRuntimeSettings(col, SITE_ID, changes, "settings:set"));
  }

  console.log(`${dryRun ? "DRY RUN, nothing written" : "UPDATED"} for site "${SITE_ID}":`);
  for (const key of SETTABLE_KEYS) {
    const marker = before[key] === after[key] ? "  " : "->";
    console.log(`  ${marker} ${key}: ${String(before[key])} => ${String(after[key])}`);
  }
}

main()
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => closeClient());