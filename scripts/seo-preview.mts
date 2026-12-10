// Read-only preview of an SEO packet for one drafted article. NO model call, nothing written.
// The draft is a deterministic stand-in made from the article itself, so you can see how checks, JSON-LD and
// blockers behave. Real titles and descriptions come from the model in phase E3-4.
//   npm run seo:preview -- art_<id>
import { assemblePacket } from "../src/engines/seo/assemble/assemble";
import { loadSeoInput } from "../src/engines/seo/gate";
import { loadSeoConfig } from "../src/lib/config/engine-3";
import { closeClient, getDb } from "../src/lib/db/client";
import { MongoSeoSource } from "../src/lib/db/seo-source";

const config = loadSeoConfig();
const source = new MongoSeoSource(await getDb(), config.site.siteId);
const articleId = process.argv[2] ?? (await source.listDrafted(1))[0]?.articleId;
if (!articleId) {
  console.log("No drafted articles.");
  await closeClient();
  process.exit(0);
}
const gate = await loadSeoInput(source, { articleId });
if (!gate.ok) {
  console.log(`${articleId}: not previewed (${gate.reason}). ${gate.detail}`);
  await closeClient();
  process.exit(0);
}
const { revision, packet } = gate.input;
const clip = (t: string, max: number) => (t.length <= max ? t : t.slice(0, t.lastIndexOf(" ", max - 1)).replace(/[,;:\s]+$/, ""));
const slug = packet.primaryKeyword.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 70);
const cat = config.taxonomy.categories[0]!;
const r = assemblePacket(
  gate.input,
  {
    titleOptions: [clip(revision.title, 60)],
    metaOptions: [clip(revision.summary, 160)],
    slug,
    categoryId: cat.id,
    tagIds: [cat.tags[0]!],
    imageBrief: "Placeholder image brief.",
    suggestedAlt: "Placeholder alt text",
  },
  { models: ["preview-stand-in"], tokens: { input: 0, output: 0 }, costUsd: 0 },
  {},
  config,
  { packetId: "seo_00000000-0000-4000-8000-000000000000", seoRevision: 1, inputHash: "preview-preview-preview", now: new Date(), articleRevisionNow: revision.revision, slugState: () => "free" },
);
console.log(`${articleId}  revision ${revision.revision}  status: ${r.status.toUpperCase()}`);
for (const f of r.failures) console.log(`  FAIL ${f.id}${f.retryable ? " (model would retry)" : " (needs a person)"}: ${f.message}`);
for (const w of r.warnings) console.log(`  warn ${w}`);
if (r.status === "ready") {
  const p = r.packet;
  console.log(`  title    ${p.titleTag}\n  meta     ${p.metaDescription}\n  address  ${p.canonicalUrl}\n  blockers ${p.publishBlockers.join(", ") || "none"}`);
  console.log(JSON.stringify(p.jsonLd, null, 2));
}
await closeClient();
