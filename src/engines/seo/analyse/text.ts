/** Small pure text helpers for Engine 3. Copied in spirit from Engine 2, never imported from it. */

/** Markdown to the words a reader sees. Link targets and bare URLs are dropped. */
export function plainText(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, " $1 ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/^[ \t]*(#{1,6}|[-*+]|>|\d+[.)])[ \t]+/gm, " ")
    .replace(/^[ \t]*\|?[ \t]*:?-{2,}:?[ \t]*(\|[ \t]*:?-{2,}:?[ \t]*)*\|?[ \t]*$/gm, " ")
    .replace(/[|`*_~]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Lowercase words and numbers, in order. Apostrophes are removed so "team's" is one word. */
export function words(text: string): string[] {
  return text.toLowerCase().replace(/['’]/g, "").match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
}

/** Very light singular form, for word-level matching only ("pipelines" = "pipeline"). */
export function stem(w: string): string {
  if (w.length > 4 && w.endsWith("ies")) return `${w.slice(0, -3)}y`;
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) return w.slice(0, -1);
  return w;
}

const STOP = new Set("a an and are be best can do does for from how i in is it my of on or our should the their them to we what when where which who why with you your".split(" "));

/** Distinct, stemmed words that carry meaning. */
export function contentStems(text: string): string[] {
  return [...new Set(words(text).filter((w) => !STOP.has(w)).map(stem))];
}

/** Share of `needles` found in `haystack` (0 when there are no needles). */
export function coverage(needles: string[], haystack: string): number {
  if (!needles.length) return 0;
  const have = new Set(words(haystack).map(stem));
  return needles.filter((n) => have.has(n)).length / needles.length;
}

/** Non-overlapping occurrences of the phrase as whole words, ignoring case and punctuation. */
export function countPhrase(text: string, phrase: string): number {
  const t = words(text);
  const p = words(phrase);
  if (!p.length) return 0;
  let n = 0;
  for (let i = 0; i + p.length <= t.length; i++) {
    if (p.every((w, k) => t[i + k] === w)) {
      n++;
      i += p.length - 1;
    }
  }
  return n;
}

export const firstWords = (text: string, n: number): string => text.split(/\s+/).filter(Boolean).slice(0, n).join(" ");

/** Like countPhrase, but "pipeline" and "pipelines" are the same word. Used for the hand-kept term lists. */
export function countStemmedPhrase(text: string, phrase: string): number {
  const t = words(text).map(stem);
  const p = words(phrase).map(stem);
  if (!p.length) return 0;
  let n = 0;
  for (let i = 0; i + p.length <= t.length; i++) {
    if (p.every((w, k) => t[i + k] === w)) {
      n++;
      i += p.length - 1;
    }
  }
  return n;
}
