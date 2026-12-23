// Engine 4's on/off switch (the pause flag in pubSettings). Touches only that one settings row.
//   npm run pub:resume      Engine 4 may publish
//   npm run pub:pause       Engine 4 publishes nothing, by hand or on a schedule
import { closeClient, getDb } from "../src/lib/db/client";
import { coreEnvSchema, readEnv } from "../src/lib/env";
import { pubSettingsId, type PubSettingsDoc } from "../src/schemas/publish/store";

const want = process.argv[2];
if (want !== "pause" && want !== "resume") {
  console.log("Usage: tsx scripts/pub-pause.mts pause|resume (use npm run pub:pause or pub:resume)");
  process.exit(1);
}
const { SITE_ID } = readEnv(coreEnvSchema);
const db = await getDb();
await db.collection<PubSettingsDoc>("pubSettings").updateOne({ _id: pubSettingsId(SITE_ID) }, { $set: { paused: want === "pause", updatedAt: new Date(), updatedBy: "pub:cli" }, $setOnInsert: { siteId: SITE_ID } }, { upsert: true });
console.log(`Engine 4 is now ${want === "pause" ? "PAUSED" : "RUNNING"}.`);
await closeClient();
