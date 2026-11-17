/** Small text helpers shared by Phase B assembly and the Quality Gate. Pure. */

export const normalizeForMatch = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

/** True when `phrase` appears in `haystack` as whole words, ignoring case and punctuation. */
export function containsPhrase(haystack: string, phrase: string): boolean {
  const p = normalizeForMatch(phrase);
  if (!p) return false;
  return ` ${normalizeForMatch(haystack)} `.includes(` ${p} `);
}

export function countWords(s: string): number {
  return s.trim().match(/\S+/g)?.length ?? 0;
}

const ABBREVIATIONS = /\b(e\.g|i\.e|vs|etc|approx|no|rs|mr|mrs|dr|pvt|ltd|inc|co)\./gi;

/** Sentences end at . ! or ? followed by a space or the end. Decimals (1.5), "Rs." and "e.g." do not end one. */
export function countSentences(s: string): number {
  const protectedText = s.replace(/(\d)[.,](\d)/g, "$1$2").replace(ABBREVIATIONS, (m) => m.slice(0, -1));
  return protectedText.split(/[.!?]+(?=\s|$)/).filter((part) => /[\p{L}\p{N}]/u.test(part)).length;
}

/** Numbers as plain digit strings: "1,00,000" -> "100000", "12.50" -> "12.5". */
export function extractNumbers(s: string): string[] {
  const out = new Set<string>();
  for (const m of s.matchAll(/\d[\d,]*(?:\.\d+)?/g)) {
    const raw = m[0].replace(/,/g, "");
    out.add(raw.includes(".") ? raw.replace(/0+$/, "").replace(/\.$/, "") : raw);
  }
  return [...out];
}

const TWO_PART_SUFFIXES = new Set(["co.in", "org.in", "gov.in", "nic.in", "ac.in", "net.in", "edu.in", "co.uk", "org.uk", "com.au", "co.nz"]);

/** The site a host belongs to ("blog.example.co.in" -> "example.co.in"). Used to count INDEPENDENT sources. */
export function siteKey(urlOrHost: string): string {
  let host = urlOrHost.trim().toLowerCase();
  try {
    host = new URL(urlOrHost).hostname.toLowerCase();
  } catch {
    // already a bare host
  }
  host = host.replace(/^www\./, "");
  const parts = host.split(".");
  if (parts.length <= 2) return host;
  return TWO_PART_SUFFIXES.has(parts.slice(-2).join(".")) ? parts.slice(-3).join(".") : parts.slice(-2).join(".");
}
