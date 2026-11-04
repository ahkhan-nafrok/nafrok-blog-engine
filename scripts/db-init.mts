// Idempotent: creates indexes and the (paused, fail-closed) runtime settings document.
import { capSeedEnvSchema, coreEnvSchema, readEnv } from "../src/lib/env";
import { closeClient, getDb } from "../src/lib/db/client";
import { collectionsFor } from "../src/lib/db/collections";
import { ensureIndexes } from "../src/lib/db/indexes";
import { ensureRuntimeSettings } from "../src/lib/db/settings";

const { SITE_ID } = readEnv(coreEnvSchema);
const caps = readEnv(capSeedEnvSchema);
const db = await getDb();

console.log("Indexes:", await ensureIndexes(db));
const settings = await ensureRuntimeSettings(collectionsFor(db).config, SITE_ID, {
  monthlySpendCapUsd: caps.MONTHLY_SPEND_CAP_USD,
  weeklySerpCallCap: caps.WEEKLY_SERP_CALL_CAP,
});
console.log("Runtime settings:", {
  engine1Paused: settings.engine1Paused,
  monthlySpendCapUsd: settings.monthlySpendCapUsd,
  weeklySerpCallCap: settings.weeklySerpCallCap,
});
await closeClient();
