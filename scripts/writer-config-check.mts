import { loadWriterConfig, writerConfigVersions } from "../src/lib/config/engine-2";
import { plannedUnits, wordRange } from "../src/engines/writer/length";
import { workflowStepWorstCaseSeconds } from "../src/schemas/writer/config";
import { Intent } from "../src/schemas/common";

/** No network, no database, no cost. Prints what Engine 2's config means in practice. */
const c = loadWriterConfig();
console.log("Engine 2 config is valid.");
console.log("Versions:", writerConfigVersions(c));
console.log(`Writing pack: status=${c.pack.status}, about ${c.packTokens} of ${c.limits.pack.maxTokens} tokens`);
if (c.pack.status === "placeholder") console.log("  NOTE: the pack is still a PLACEHOLDER. Replace it with your real theme, samples and brand facts.");
console.log("Word ranges (standard / short / long):");
for (const intent of Intent.options) {
  const f = (m: "standard" | "short" | "long") => { const r = wordRange(c.rules, intent, m); return `${r.min}-${r.max} (target ${r.target})`; };
  console.log(`  ${intent.padEnd(14)} ${f("standard")}  |  ${f("short")}  |  ${f("long")}`);
}
const t = wordRange(c.rules, "informational").target;
console.log(`Draft calls for a ${t}-word article: about ${plannedUnits(t, c.limits.draft.unitTargetWords)} (plus 1 outline call)`);
console.log(`Worst case of one model step: ${Math.ceil(workflowStepWorstCaseSeconds(c.limits))} s of ${c.limits.step.maxSeconds} s allowed (checked at 90%)`);
console.log(`Per-article budget: ${c.limits.runBudget.maxModelCalls} calls, $${c.limits.runBudget.maxCostUsd}`);
console.log(`Prices verified: ${c.limits.pricing.verified}`);
