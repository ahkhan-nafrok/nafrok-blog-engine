/**
 * Local Phase B runner: the SAME code the "topic brief" Inngest function runs, executed here so you can watch it.
 *
 *   npm run brief:run -- --list                       (topics waiting for a brief, and briefs already made)
 *   npm run brief:run -- --topic=top_<uuid>           (make the brief for ONE approved topic)
 *   npm run brief:run -- --topic=top_<uuid> --show    (print the stored packet afterwards, or only with --show)
 *
 * Spends real SERP credits (1 per brief, at most 4) and one model call. It does NOT unpause the engine.
 * A topic must be `approved` (approve it on the Topics page first).
 */
import { runPhaseB } from "@/engines/research/phase-b/run";
import { closeClient, getDb } from "@/lib/db/client";
import { collectionsFor } from "@/lib/db/collections";
import { loadEngine1Config } from "@/lib/config/engine-1";
import { makeBriefDeps } from "@/lib/brief-deps";

const args = Object.fromEntries(
  process.argv.slice(2).flatMap((a) => {
    const m = /^--([^=]+)(?:=(.*))?$/.exec(a);
    return m ? [[m[1], m[2] ?? "true"]] : [];
  }),
) as Record<string, string>;

async function main(): Promise<void> {
  const siteId = loadEngine1Config().site.siteId;
  const cols = collectionsFor(await getDb());

  if (args["list"]) {
    const rows = await cols.topics.find({ siteId, status: { $in: ["approved", "brief_ready", "queued"] } }).sort({ updatedAt: -1 }).limit(50).toArray();
    if (rows.length === 0) console.log("No approved topics. Approve one on the Topics page first.");
    for (const t of rows) console.log(`${t._id}  ${t.status.padEnd(11)}  ${t.displayKeyword}${t.brief ? `  [${t.brief.outcome}]` : ""}`);
    return;
  }

  const topicId = args["topic"];
  if (!topicId) throw new Error("Pass --topic=top_<uuid> (see --list) or --list");

  if (!args["show"] || args["run"]) {
    const t0 = Date.now();
    const result = await runPhaseB(
      makeBriefDeps,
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
      { topicId },
    );
    console.log(`\nResult: ${JSON.stringify(result, null, 2)}  (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
    if (result.outcome === "skipped" && result.reason === "paused") {
      console.log("Engine is paused. Run: npm run settings:set -- engine1Paused=false   (set it back afterwards if you want)");
    }
  }

  const topic = await cols.topics.findOne({ _id: topicId, siteId });
  if (!topic) throw new Error("topic not found");
  console.log(`\nTopic: ${topic.displayKeyword}  status=${topic.status}  brief=${JSON.stringify(topic.brief ? { ...topic.brief, candidateJson: topic.brief.candidateJson ? "(stored)" : undefined } : null)}`);
  const packet = await cols.topicPackets.find({ topicId, siteId }).sort({ packetVersion: -1 }).limit(1).next();
  if (packet) {
    const { trail, ...rest } = packet;
    console.log("\n=== PACKET ===");
    console.log(JSON.stringify(rest, null, 2));
    console.log(`\n(trail: ${trail?.pages.length ?? 0} pages read, ${trail?.skipped.length ?? 0} skipped, gate notes: ${trail?.gate.notes.join("; ") || "none"})`);
  } else {
    console.log("\nNo packet stored for this topic.");
  }
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => closeClient());
