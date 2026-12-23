// Shows what Engine 4 would publish for one article, without writing anything.
//   npm run pub:preview -- art_<id>
// Needs an image attached on the Publish screen to show the tags; otherwise prints the checklist only.
import { reviewArticle } from "../src/engines/publish/review";
import { closeClient } from "../src/lib/db/client";
import { makePublishDeps } from "../src/lib/publish-deps";

const articleId = process.argv[2];
if (!articleId || !/^art_[0-9a-f-]{36}$/.test(articleId)) {
  console.log("Usage: npm run pub:preview -- art_<id>");
  process.exit(1);
}
const deps = await makePublishDeps();
const { gate, pub } = await reviewArticle(deps, articleId, { bylineConfirmed: true, checkLinks: true });
console.log(`status: ${pub?.status ?? "not started"} | live: ${pub?.live ? `${pub.live.state} v${pub.live.version}` : "never"}`);
for (const c of gate.checks) console.log(`${c.ok ? "pass" : c.kind === "hard" ? "FAIL" : c.kind === "ack" ? "WARN" : "note"}  ${c.id}  ${c.message}`);
console.log(`ready to approve: ${gate.hardOk}${gate.contentHash ? ` | fingerprint ${gate.contentHash.slice(0, 16)}…` : ""}`);
if (gate.candidate) {
  console.log("\n--- head tags ---");
  console.log(`<title>${gate.candidate.head.title}</title>`);
  for (const t of gate.candidate.head.tags) console.log(t.tag === "meta" ? `${t.attrs.property ?? t.attrs.name} = ${t.attrs.content}` : `link ${t.attrs.rel} -> ${t.attrs.href}`);
  console.log("\n--- JSON-LD (dates are added at publish) ---");
  console.log(JSON.stringify(gate.candidate.jsonLd, null, 2));
}
await closeClient();
