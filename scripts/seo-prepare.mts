// Runs Engine 3's whole pipeline for ONE drafted article against your real database, with the STAND-IN drafter
// (no model, no cost). It reads Engine 1/2 data and writes ONLY Engine 3's own seo* collections. This is the first
// real-MongoDB test of claims, packets and slugs. Packets it writes are labelled "standin"; E3-4 supersedes them.
//   npm run seo:prepare -- art_<id> --standin          (refuses to run without --standin)
//   add --again to redo an article that already has a packet
import { randomUUID } from "node:crypto";
import { standinDrafter } from "../src/engines/seo/draft/standin";
import { runSeoPrepare } from "../src/engines/seo/run";
import { loadSeoConfig } from "../src/lib/config/engine-3";
import { closeClient, getDb } from "../src/lib/db/client";
import { MongoSeoSlugStore } from "../src/lib/db/seo-slugs";
import { MongoSeoSource } from "../src/lib/db/seo-source";
import { MongoSeoOverrideStore, MongoSeoPacketStore, MongoSeoStateStore } from "../src/lib/db/seo-store";

const articleId = process.argv[2];
if (!articleId?.startsWith("art_") || !process.argv.includes("--standin")) {
  console.log("Usage: npm run seo:prepare -- art_<id> --standin   [--again]");
  process.exit(1);
}
const config = loadSeoConfig();
const db = await getDb();
const deps = {
  source: new MongoSeoSource(db, config.site.siteId),
  slugs: new MongoSeoSlugStore(db),
  states: new MongoSeoStateStore(db),
  packets: new MongoSeoPacketStore(db),
  overrides: new MongoSeoOverrideStore(db),
  settings: { isPaused: async () => false, setPaused: async () => undefined }, // this command is you asking explicitly, so the pause switch does not apply
  budget: { monthToDateUsd: async () => 0 },
  drafter: standinDrafter,
  config,
  now: () => new Date(),
  newId: () => randomUUID(),
};
/** Like Inngest: results are saved as JSON between steps. */
const step = {
  async run<T>(_name: string, fn: () => Promise<T>): Promise<T> {
    const r = await fn();
    return (r === undefined ? r : JSON.parse(JSON.stringify(r))) as T;
  },
};
const again = process.argv.includes("--again");
const outcome = await runSeoPrepare(async () => deps, step, { articleId, mode: again ? "manual" : "auto", runKey: `cli${Date.now()}`, ...(again ? { salt: String(Date.now()) } : {}) }, config);
console.log(outcome);
const state = await deps.states.get(config.site.siteId, articleId);
console.log("state:", state && { status: state.status, articleRevision: state.articleRevision, currentPacketId: state.currentPacketId, failure: state.failure });
await closeClient();
