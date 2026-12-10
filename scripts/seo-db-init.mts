// Idempotent: creates Engine 3's own indexes and its (paused) settings document. Touches no other collection.
import { coreEnvSchema, readEnv } from "../src/lib/env";
import { closeClient, getDb } from "../src/lib/db/client";
import { ensureSeoDatabase } from "../src/lib/db/seo-collections";

const { SITE_ID } = readEnv(coreEnvSchema);
const result = await ensureSeoDatabase(await getDb(), SITE_ID);
console.log("Engine 3 indexes:", result.indexes);
console.log("Engine 3 paused:", result.paused);
await closeClient();
