/**
 * Small pure text helpers for Engine 2. COPIED here on purpose, never imported from Engine 1 or src/lib/ai
 * (file 04, section 3.1 rule 2): Engine 2 must keep working if Engine 1's helpers change.
 */

/** Rough token estimate, only to refuse oversized prompts and size the pack. 3.5 characters per token errs high for English. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 3.5);
}

/**
 * Words a reader would count. Markdown is stripped first so headings marks, list markers, table pipes, code ticks and
 * link targets do not count: `[text](https://x)` counts as the word "text".
 */
export function countWords(markdown: string): number {
  const plain = markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, " $1 ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, " $1 ")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/^[ \t]*(#{1,6}|[-*+]|>|\d+[.)])[ \t]+/gm, " ")
    .replace(/^[ \t]*\|?[ \t]*:?-{2,}:?[ \t]*(\|[ \t]*:?-{2,}:?[ \t]*)*\|?[ \t]*$/gm, " ")
    .replace(/[|`*_~>#]/g, " ");
  const words = plain.match(/[\p{L}\p{N}][\p{L}\p{N}'’.,%₹/-]*/gu);
  return words ? words.length : 0;
}

/** Mentions of the brand name in running text. Link targets and bare URLs do not count (a link to nafrok.com is not a mention). */
export function countBrandMentions(markdown: string, brand = "NAFROK"): number {
  const plain = markdown.replace(/\]\([^)]*\)/g, "]").replace(/https?:\/\/\S+/g, " ");
  const re = new RegExp(`\\b${brand.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "gi");
  return (plain.match(re) ?? []).length;
}

/** The last `n` whitespace-separated words of a text, for continuity between draft units. */
export function tailWords(text: string, n: number): string {
  if (n <= 0) return "";
  const words = text.trim().split(/\s+/);
  return words.length <= n ? words.join(" ") : words.slice(-n).join(" ");
}
