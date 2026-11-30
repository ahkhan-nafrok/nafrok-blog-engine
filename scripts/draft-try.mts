import { writeFileSync } from "node:fs";
import { createWriterModelClient } from "../src/lib/writer-model";
import { getDb } from "../src/lib/db/client";
import { collectionsFor } from "../src/lib/db/collections";
import { MongoPacketSource } from "../src/lib/db/packet-source";
import { createOutline } from "../src/engines/writer/outline/create";
import { draftUnit } from "../src/engines/writer/draft/create";
import { assembleDraft } from "../src/engines/writer/draft/assemble";
import { packetProblems } from "../src/engines/writer/contract";
import { wordRange } from "../src/engines/writer/length";
import { unitsOf } from "../src/schemas/writer/outline";
import type { DraftUnitDoc } from "../src/schemas/writer/article";

/**
 * ONE whole real article (outline + every unit) for one queued topic, printed and optionally saved to a Markdown file.
 * Costs roughly 5 to 10 cents. Saves NOTHING to the database: no article, no topic change.
 * Usage: npm run draft:try -- --topic=top_<id> [--length=short|standard|long] [--insight="your experience"] [--out=article.md]
 */
const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const topicId = arg("topic");
const length = (arg("length") ?? "auto") as "auto" | "short" | "standard" | "long";
const insight = arg("insight");
const out = arg("out");
if (!topicId) { console.error('Usage: npm run draft:try -- --topic=top_<id> [--length=...] [--insight="..."] [--out=article.md]'); process.exit(1); }

const { client, config } = await createWriterModelClient();
const packet = await new MongoPacketSource(collectionsFor(await getDb()), config.site.siteId).getLatestPacket(topicId);
if (!packet) { console.error(`No packet found for ${topicId}`); process.exit(1); }
const bad = packetProblems(packet);
if (bad.length) { console.error("Packet is not usable:", bad); process.exit(1); }

const t0 = Date.now();
const deps = { client, config };
const o = await createOutline(deps, { packet, topicId, insight, lengthMode: length });
console.log(`Outline: ${o.outline.sections.length} sections, ${unitsOf(o.outline).length} units (attempts ${o.attempts})`);
const done: DraftUnitDoc[] = [];
const notes: string[] = [...o.notes];
let calls = o.usage.calls;
let cost = o.usage.costUsd;
for (const u of unitsOf(o.outline)) {
  const r = await draftUnit(deps, { packet, topicId, insight, outline: o.outline, unit: u.unit, previous: done });
  done.push(r.doc);
  calls += r.usage.calls; cost += r.usage.costUsd; notes.push(...r.notes.map((n) => `unit ${u.unit}: ${n}`));
  console.log(`Unit ${u.unit}/${unitsOf(o.outline).length}: ${r.usage.outputTokens} output tokens, attempts ${r.attempts}`);
}
const a = assembleDraft(o.outline, done);
const md = `# ${o.outline.title}\n\n${a.markdown}\n`;
console.log("\n" + "=".repeat(70) + "\n" + md + "=".repeat(70));
const range = wordRange(config.rules, packet.searchIntent, length);
console.log(`\nWords: ${a.words} (allowed ${range.min}-${range.max}, target ${range.target})`);
console.log(`Model calls: ${calls}  tokens in ${a.inputTokens + o.usage.inputTokens}, out ${a.outputTokens + o.usage.outputTokens}  cost about $${cost.toFixed(4)} (prices unverified)`);
console.log(`Time: ${Math.round((Date.now() - t0) / 1000)} s   Facts used: ${a.factsUsed.map((n) => `f${n}`).join(", ") || "none"}   Claims to verify: ${a.claimsToVerify.length}`);
for (const c of a.claimsToVerify) console.log(`  [VERIFY] ${c}`);
if (notes.length) console.log("Notes:", notes);
if (out) { writeFileSync(out, md, "utf8"); console.log(`Saved to ${out}`); }
process.exit(0);
