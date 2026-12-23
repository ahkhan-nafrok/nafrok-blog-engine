/** Small, dependency-free helpers for the Markdown subset Engine 2 writes: ## and ### headings, paragraphs, - lists, tables, one link. */

export type Heading = { level: 2 | 3; text: string; id: string };

export function headingId(text: string): string {
  const s = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
  return s || "section";
}

export function headingsOf(md: string): Heading[] {
  const out: Heading[] = [];
  const seen = new Map<string, number>();
  let fenced = false;
  for (const line of md.split(/\r?\n/)) {
    if (/^\s*```/.test(line)) fenced = !fenced;
    if (fenced) continue;
    const m = /^(#{2,3})\s+(.+?)\s*#*\s*$/.exec(line);
    if (!m) continue;
    const text = m[2]!.replace(/[*_`]/g, "").trim();
    if (!text) continue;
    const base = headingId(text);
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    out.push({ level: m[1]!.length as 2 | 3, text, id: n === 1 ? base : `${base}-${n}` });
  }
  return out;
}

/** A claim marker Engine 2 leaves when it could not source something. It must never reach the public. */
export const hasVerifyMarker = (md: string) => /\[VERIFY\b/i.test(md);

/** Every http(s) link in the text: [label](url) and bare URLs, without duplicates. */
export function linksOf(md: string): string[] {
  const found = new Set<string>();
  for (const m of md.matchAll(/\]\((https?:\/\/[^\s)]+)\)/g)) found.add(m[1]!.replace(/[.,;:]+$/, ""));
  for (const m of md.matchAll(/(?<![(\w/])(https?:\/\/[^\s)<>\]]+)/g)) found.add(m[1]!.replace(/[.,;:]+$/, ""));
  return [...found];
}

export const readingMinutes = (words: number, wordsPerMinute: number) => Math.max(1, Math.ceil(words / wordsPerMinute));

export const humanise = (id: string) => id.replace(/-/g, " ").replace(/\s+/g, " ").trim();
