/**
 * Shows what a research run stored, so you can review the shortlist (M6 acceptance).
 *
 *   npm run research:show                     latest run
 *   npm run research:show -- --run=cloud-2    a specific run key
 *   npm run research:show -- --all            also list the 40 best non-shortlisted topics
 *
 * Read-only: it never writes to the database.
 */
import { closeClient, getDb } from "@/lib/db/client";
import { collectionsFor } from "@/lib/db/collections";
import { coreEnvSchema, readEnv } from "@/lib/env";
import type { TopicDoc } from "@/schemas";

const args = process.argv.slice(2);
const runKeyArg = args.find((a) => a.startsWith("--run="))?.slice("--run=".length);
const showAll = args.includes("--all");

function sourceLabel(t: TopicDoc): string {
  const labels = t.sources.map((s) => (s.kind === "competitor_sitemap" || s.kind === "feed" ? `${s.kind}(${s.name})` : s.kind));
  return [...new Set(labels)].join(", ");
}

function line(t: TopicDoc, i: number): string {
  const score = String(t.score ?? "-").padStart(5);
  return `${String(i + 1).padStart(2)}. ${score}  rel ${t.relevance ?? "-"}  ${(t.intent ?? "-").padEnd(13)} ${t.type.padEnd(17)} ${t.displayKeyword}\n      sources: ${sourceLabel(t)}`;
}

async function main(): Promise<void> {
  const { SITE_ID } = readEnv(coreEnvSchema);
  const cols = collectionsFor(await getDb());
  const run = runKeyArg
    ? await cols.researchRuns.findOne({ siteId: SITE_ID, runKey: runKeyArg })
    : await cols.researchRuns.find({ siteId: SITE_ID }).sort({ startedAt: -1 }).limit(1).next();
  if (!run) throw new Error(runKeyArg ? `No run with key "${runKeyArg}"` : "No runs found");

  const topics = await cols.topics.find({ siteId: SITE_ID, researchRunId: run._id }).toArray();
  const byScore = (a: TopicDoc, b: TopicDoc) => (b.score ?? 0) - (a.score ?? 0);

  console.log(`Run ${run.runKey}  status=${run.status}  topics=${topics.length}`);

  const firstKinds: Record<string, number> = {};
  for (const t of topics) {
    const k = t.sources[0]?.kind ?? "unknown";
    firstKinds[k] = (firstKinds[k] ?? 0) + 1;
  }
  console.log("Topics by first source:", firstKinds);
  console.log("Marked time-sensitive:", topics.filter((t) => t.timeSensitive).length);

  const shortlist = topics.filter((t) => t.status === "shortlisted").sort(byScore);
  console.log(`\n=== SHORTLIST (${shortlist.length}) ===`);
  shortlist.forEach((t, i) => console.log(line(t, i)));

  if (showAll) {
    const rest = topics.filter((t) => t.status !== "shortlisted").sort(byScore).slice(0, 40);
    console.log(`\n=== NEXT 40 BY SCORE (not shortlisted) ===`);
    rest.forEach((t, i) => console.log(line(t, i)));
  }

  console.log("\nReview: for each shortlist row decide relevant yes/no for a NAFROK reader. Target: at least 70% yes.");
}

main()
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => closeClient());
