import type { WriterPack } from "@/schemas/writer/config";
import { estimateTokens } from "../text";

/**
 * Turns the writing pack into the text block that goes into the system prompt of every Engine 2 call.
 * DETERMINISTIC on purpose: the same pack always gives byte-identical text, so the provider can reuse its cached prefix
 * (file 01, C4). Fixed headings, fixed order, no dates, no ids that change between articles.
 */
export function buildPackText(pack: WriterPack, opts: { includeSamples?: boolean } = {}): string {
  const lines = (title: string, items: readonly string[]): string[] => (items.length ? [`${title}:`, ...items.map((i) => `- ${i}`), ""] : []);
  const out: string[] = [
    ...lines("VOICE", pack.theme.voice),
    ...lines("SENTENCES", pack.theme.sentenceStyle),
    `READING LEVEL: ${pack.theme.readingLevel}`,
    "",
    ...lines("STRUCTURE", pack.theme.structure),
    ...lines("FORMATTING", pack.theme.formatting),
    ...lines("HOW TO REFER TO NAFROK", pack.theme.brandReference),
    ...lines("NEVER USE THESE PHRASES", pack.neverSay),
    ...lines("FACTS YOU MAY STATE ABOUT NAFROK (nothing else about NAFROK may be claimed)", pack.brandFacts.facts),
    ...lines("NEVER CLAIM", pack.brandFacts.forbiddenClaims),
  ];
  if (opts.includeSamples !== false) for (const s of pack.samples) out.push(`SAMPLE ${s.id} (${s.note}):`, s.text, "");
  return out.join("\n").trimEnd();
}

export class PackTooLargeError extends Error {
  constructor(
    public readonly tokens: number,
    public readonly maxTokens: number,
  ) {
    super(`The writing pack is about ${tokens} tokens; the ceiling is ${maxTokens}. Shorten the theme, samples or brand facts.`);
    this.name = "PackTooLargeError";
  }
}

/** Estimated tokens of the pack text. Throws PackTooLargeError when it is over the ceiling; returns the estimate otherwise. */
export function checkPackSize(pack: WriterPack, maxTokens: number): number {
  const tokens = estimateTokens(buildPackText(pack));
  if (tokens > maxTokens) throw new PackTooLargeError(tokens, maxTokens);
  return tokens;
}
