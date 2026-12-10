import { loadSeoConfig, seoConfigVersions } from "../src/lib/config/engine-3";
import { seoStepWorstCaseSeconds } from "../src/schemas/seo/config";

/** No network, no database, no cost. Prints what Engine 3's config means in practice. */
const c = loadSeoConfig();
console.log("Engine 3 config is valid.");
console.log("Versions:", seoConfigVersions(c));
console.log(`Post address: ${c.site.baseUrl}${c.publish.blogPath}/<slug>`);
console.log(`Byline: ${c.publish.author.name}${c.publish.author.jobTitle ? `, ${c.publish.author.jobTitle}` : ""}`);
console.log(`Categories: ${c.taxonomy.categories.map((x) => x.id).join(", ")} (max ${c.rules.maxTags} tags)`);
console.log(`Internal links: ${c.links.links.length}, of which placeholders: ${c.links.links.filter((l) => l.status === "placeholder").length}`);
console.log(`Worst case of one model step: ${Math.ceil(seoStepWorstCaseSeconds(c.limits))} s of ${c.limits.step.maxSeconds} s`);
console.log(`Per-run budget: ${c.limits.runBudget.maxModelCalls} calls, $${c.limits.runBudget.maxCostUsd}; monthly sub-budget $${c.limits.monthlySubBudgetUsd}`);
console.log(`Prices verified: ${c.limits.pricing.verified}`);
