// Engine 3's on/off switch (the pause flag in seoSettings). Touches only that one settings row.
//   npm run seo:resume      Engine 3 may start runs
//   npm run seo:pause       Engine 3 starts nothing new (a run in progress stops before its next model call)
import { closeClient, getDb } from "../src/lib/db/client";
import { seoSettingsId } from "../src/lib/db/seo-collections";
import { coreEnvSchema, readEnv } from "../src/lib/env";
import type { SeoSettingsDoc } from "../src/schemas/seo/store";

const want = process.argv[2];
if (want !== "pause" && want !== "resume") {
  console.log("Usage: tsx scripts/seo-pause.mts pause|resume (use npm run seo:pause or seo:resume)");
  process.exit(1);
}
const { SITE_ID } = readEnv(coreEnvSchema);
const db = await getDb();
const _id = seoSettingsId(SITE_ID);
await db.collection<SeoSettingsDoc>("seoSettings").updateOne({ _id }, { $set: { paused: want === "pause", updatedAt: new Date(), updatedBy: "seo:cli" }, $setOnInsert: { siteId: SITE_ID } }, { upsert: true });
console.log(`Engine 3 is now ${want === "pause" ? "PAUSED" : "RUNNING"}.`);
await closeClient();
