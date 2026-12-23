// Idempotent: creates Engine 4's own indexes and its (paused) settings document. Touches no other collection.
import { coreEnvSchema, readEnv } from "../src/lib/env";
import { closeClient, getDb } from "../src/lib/db/client";
import { ensurePubDatabase } from "../src/lib/db/pub-collections";

const { SITE_ID } = readEnv(coreEnvSchema);
const result = await ensurePubDatabase(await getDb(), SITE_ID);
console.log("Engine 4 indexes:", result.indexes);
console.log("Engine 4 paused:", result.paused);
await closeClient();
