// Read-only. Analyses drafted articles with code alone: no model call, no cost, nothing written.
//   npm run seo:analyse                 every drafted article (newest 20)
//   npm run seo:analyse -- art_<id>     one article
import { analyseArticle } from "../src/engines/seo/analyse/analyse";
import { loadSeoInput } from "../src/engines/seo/gate";
import { loadSeoConfig } from "../src/lib/config/engine-3";
import { closeClient, getDb } from "../src/lib/db/client";
import { MongoSeoSource } from "../src/lib/db/seo-source";

const config = loadSeoConfig();
const source = new MongoSeoSource(await getDb(), config.site.siteId);
const wanted = process.argv[2];
const ids = wanted ? [wanted] : (await source.listDrafted(20)).map((a) => a.articleId);
if (!ids.length) console.log("No drafted articles.");

for (const articleId of ids) {
  const gate = await loadSeoInput(source, { articleId });
  if (!gate.ok) {
    console.log(`\n${articleId}: not analysed (${gate.reason}). ${gate.detail}`);
    continue;
  }
  const a = analyseArticle(gate.input, config, { now: new Date() });
  console.log(`\n${articleId}  revision ${gate.input.revision.revision}  "${gate.input.revision.title}"`);
  console.log(`  keyword "${a.primary.keyword}": title ${a.primary.exact.title}, intro ${a.primary.exact.intro}, heading ${a.primary.exact.heading}, body ${a.primary.exact.bodyCount}`);
  console.log(`  answers first: ${a.answerFirst}   FAQ items: ${a.faq.length}`);
  for (const q of a.questions) console.log(`  question [${q.coverage}] ${q.question}`);
  for (const l of a.relatedLinks) console.log(`  related link [${l.status}] ${l.title} (score ${l.score})`);
  for (const r of a.reports) console.log(`  ${r.severity.toUpperCase().padEnd(6)} ${r.id}: ${r.finding}${r.suggestion ? ` -> ${r.suggestion}` : ""}`);
}
await closeClient();
