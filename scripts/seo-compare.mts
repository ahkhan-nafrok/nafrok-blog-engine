// Runs the REAL models (Luna, then Terra) on one drafted article and shows what each would produce, side by side.
// Costs a fraction of a cent (the calls are written to the shared usage log as stage e3_seo). Writes NO SEO packet,
// state or slug: it is a read-only test of prompt quality and prices.
//   npm run seo:compare -- art_<id> --yes
import { analyseArticle } from "../src/engines/seo/analyse/analyse";
import { assemblePacket } from "../src/engines/seo/assemble/assemble";
import { loadSeoInput } from "../src/engines/seo/gate";
import { loadSeoConfig } from "../src/lib/config/engine-3";
import { closeClient, getDb } from "../src/lib/db/client";
import { MongoSeoSource } from "../src/lib/db/seo-source";
import { createSeoModel } from "../src/lib/seo-model";
import { randomUUID } from "node:crypto";

const config = loadSeoConfig();
const source = new MongoSeoSource(await getDb(), config.site.siteId);
const articleId = process.argv.find((a) => a.startsWith("art_")) ?? (await source.listDrafted(1))[0]?.articleId;
if (!process.argv.includes("--yes")) {
  console.log("This calls the real Luna and Terra models (about 2 calls, a fraction of a cent). Add --yes to run it.");
  await closeClient();
  process.exit(0);
}
if (!articleId) {
  console.log("No drafted articles.");
  await closeClient();
  process.exit(0);
}
const gate = await loadSeoInput(source, { articleId });
if (!gate.ok) {
  console.log(`${articleId}: not usable (${gate.reason}). ${gate.detail}`);
  await closeClient();
  process.exit(0);
}
const now = new Date();
const { drafter, budget } = await createSeoModel(config, () => new Date());
console.log(`${articleId} revision ${gate.input.revision.revision}  prompt ${drafter.id}  Engine 3 spend this month: $${(await budget.monthToDateUsd()).toFixed(4)} of $${config.limits.monthlySubBudgetUsd}`);
const spent = await budget.monthToDateUsd();
if (spent >= config.limits.monthlySubBudgetUsd) {
  console.log("Engine 3's monthly sub-budget is used up. Not calling the models.");
  await closeClient();
  process.exit(0);
}
const analysis = analyseArticle(gate.input, config, { now });
for (const tier of ["primary", "escalation"] as const) {
  const runId = `compare-${randomUUID()}`;
  console.log(`\n=== ${tier === "primary" ? "Luna" : "Terra"} (${tier}) ===`);
  try {
    const r = await drafter.draft({ input: gate.input, analysis, config, tier, attempt: 1, problems: [], runId });
    console.log(`tokens in/out ${r.meta.tokens.input}/${r.meta.tokens.output}  cost $${r.meta.costUsd.toFixed(5)}  model ${r.meta.models.join(",")}`);
    console.log(JSON.stringify(r.draft, null, 2));
    const parsed = (await import("../src/schemas/seo/draft")).SeoDraft.safeParse(r.draft);
    if (!parsed.success) {
      console.log("UNUSABLE:", parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".")} ${i.message}`).join("; "));
    } else {
      const a = assemblePacket(gate.input, parsed.data, r.meta, {}, config, { packetId: "seo_00000000-0000-4000-8000-000000000000", seoRevision: 1, inputHash: "compare-compare-compare-1", now, articleRevisionNow: gate.input.revision.revision, slugState: () => "free" });
      console.log(`checks: ${a.status.toUpperCase()}`);
      for (const f of a.failures) console.log(`  FAIL ${f.id}${f.retryable ? " (would retry)" : ""}: ${f.message}`);
      for (const w of a.warnings) console.log(`  warn ${w}`);
      if (a.status === "ready") console.log(`  chosen title (${a.packet.titleTag.length} chars): ${a.packet.titleTag}\n  chosen meta (${a.packet.metaDescription.length} chars): ${a.packet.metaDescription}`);
    }
  } catch (e) {
    console.log(`failed: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (tier === "primary") await new Promise((r) => setTimeout(r, (config.limits.spacing.minGapSeconds + 1) * 1000));
}
await closeClient();
