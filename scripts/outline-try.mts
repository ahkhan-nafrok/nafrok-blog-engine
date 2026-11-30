import { createWriterModelClient } from "../src/lib/writer-model";
import { getDb } from "../src/lib/db/client";
import { collectionsFor } from "../src/lib/db/collections";
import { MongoPacketSource } from "../src/lib/db/packet-source";
import { createOutline } from "../src/engines/writer/outline/create";
import { packetProblems } from "../src/engines/writer/contract";
import { estimateTokens } from "../src/engines/writer/text";
import { buildOutlineSystem } from "../src/engines/writer/prompts/outline.v1";

/**
 * ONE real outline call for one queued topic. Costs a few cents. Saves nothing: no article, no topic change.
 * Usage: npm run outline:try -- --topic=top_<id> [--length=short|standard|long]
 */
const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const topicId = arg("topic");
const length = (arg("length") ?? "auto") as "auto" | "short" | "standard" | "long";
if (!topicId) { console.error("Usage: npm run outline:try -- --topic=top_<id> [--length=short|standard|long]"); process.exit(1); }

const { client, config } = await createWriterModelClient();
const source = new MongoPacketSource(collectionsFor(await getDb()), config.site.siteId);
const packet = await source.getLatestPacket(topicId);
if (!packet) { console.error(`No packet found for ${topicId}`); process.exit(1); }
const bad = packetProblems(packet);
if (bad.length) { console.error("Packet is not usable:", bad); process.exit(1); }

console.log(`Outline prompt v1, system prompt about ${estimateTokens(buildOutlineSystem(config.pack))} tokens, effort=${config.limits.reasoningEffort.e2_outline}`);
const r = await createOutline({ client, config }, { packet, topicId, lengthMode: length });
console.log(`\n${r.outline.title}\n${r.outline.summary}\n`);
for (const s of r.outline.sections) {
  console.log(`[unit ${s.unit}] ${s.id} ${s.kind.padEnd(5)} ${String(s.targetWords).padStart(3)}w  ${s.heading || "(opening)"}  covers=${s.covers.map((i) => `m${i + 1}`).join(",") || "-"}`);
  console.log(`          ${s.purpose}`);
}
if (r.notes.length) console.log("\nNotes:", r.notes);
const u = r.usage;
console.log(`\nCalls: ${u.calls} (attempts ${r.attempts})  tokens in ${u.inputTokens}, out ${u.outputTokens}  cost about $${u.costUsd.toFixed(4)} (prices unverified)`);
const visible = estimateTokens(JSON.stringify(r.outline));
console.log(`Visible output about ${visible} tokens, so reasoning used about ${Math.max(0, u.outputTokens - visible)} of the ${config.limits.modelCalls.e2_outline.maxOutputTokens} ceiling.`);
process.exit(0);
