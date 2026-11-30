import type { DraftUnitDoc } from "@/schemas/writer/article";
import type { Outline } from "@/schemas/writer/outline";
import { unitsOf } from "@/schemas/writer/outline";
import { countWords } from "../text";

export type AssembledDraft = {
  /** Title is NOT included: the title is stored separately (outline.title). */
  markdown: string;
  words: number;
  claimsToVerify: string[];
  /** Key-fact numbers used anywhere, sorted, unique. */
  factsUsed: number[];
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
};

/** The units, in order, joined into one article body. Throws when a unit is missing or duplicated: never assembles a partial article. */
export function assembleDraft(outline: Outline, units: DraftUnitDoc[]): AssembledDraft {
  const expected = unitsOf(outline).map((u) => u.unit);
  const have = [...units].sort((a, b) => a.unit - b.unit);
  if (have.length !== expected.length || have.some((u, i) => u.unit !== expected[i])) {
    throw new Error(`Cannot assemble: need units ${expected.join(", ")}, have ${have.map((u) => u.unit).join(", ") || "none"}`);
  }
  const markdown = have.map((u) => u.markdown.trim()).join("\n\n");
  return {
    markdown,
    words: countWords(markdown),
    claimsToVerify: have.flatMap((u) => u.claimsToVerify),
    factsUsed: [...new Set(have.flatMap((u) => u.factsUsed))].sort((a, b) => a - b),
    costUsd: have.reduce((a, u) => a + u.costUsd, 0),
    inputTokens: have.reduce((a, u) => a + u.inputTokens, 0),
    outputTokens: have.reduce((a, u) => a + u.outputTokens, 0),
  };
}
