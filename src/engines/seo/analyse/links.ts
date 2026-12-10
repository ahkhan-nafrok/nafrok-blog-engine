import type { SeoLinks } from "@/schemas/seo/config";
import type { Structure } from "./structure";
import { countStemmedPhrase, plainText } from "./text";

export type RelatedLink = { id: string; title: string; url: string; status: "placeholder" | "live"; score: number };

/** Below this a page is only mentioned in passing and is not suggested. */
const MIN_SCORE = 3;
const BODY_CAP = 3;

/** Where a link really points: the same-site key "origin + path", or null for an unreadable URL. Query and fragment are ignored. */
const target = (url: string, baseUrl: string): string | null => {
  try {
    const u = new URL(url, baseUrl);
    return `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
  } catch {
    return null;
  }
};

/**
 * Up to `max` internal pages that fit the post, from the hand-kept list. The page the call to action already links to
 * is left out. These are rendered AROUND the article by the blog template: Engine 2 allows only one link inside it.
 */
export function relatedLinks(a: {
  links: SeoLinks;
  baseUrl: string;
  keywords: string[];
  title: string;
  body: string;
  structure: Structure;
  max: number;
}): RelatedLink[] {
  const linked = new Set(a.structure.links.map((l) => target(l.url, a.baseUrl)));
  const body = plainText(a.body);
  const headings = a.structure.headings.map((h) => h.text).join(" . ");
  const keywords = a.keywords.join(" . ");
  return a.links.links
    .map((link) => {
      let score = 0;
      for (const term of link.terms) {
        if (countStemmedPhrase(keywords, term)) score += 5;
        if (countStemmedPhrase(a.title, term)) score += 3;
        if (countStemmedPhrase(headings, term)) score += 2;
        score += Math.min(BODY_CAP, countStemmedPhrase(body, term));
      }
      return { id: link.id, title: link.title, url: new URL(link.path, a.baseUrl).toString(), status: link.status, score, path: link.path };
    })
    .filter((l) => l.score >= MIN_SCORE && !linked.has(target(l.url, a.baseUrl)))
    .sort((x, y) => y.score - x.score || x.id.localeCompare(y.id))
    .slice(0, a.max)
    .map((l) => ({ id: l.id, title: l.title, url: l.url, status: l.status, score: l.score }));
}
