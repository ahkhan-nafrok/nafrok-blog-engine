import type { Heading } from "@/tools/headings/types";
import { normalizeForMatch } from "../quality-gate/text";

/** Small pure cleaners for web text that ends up in a brief (Patch 12). No I/O, no model, no database. */

const TRACKING_PARAM = /^(utm_.*|srsltid|gclid|gbraid|wbraid|fbclid|msclkid|yclid|dclid|mc_cid|mc_eid|igshid|_ga|_gl|vero_id|ref_src)$/i;

/** Removes tracking parameters and the #fragment, so a stored source URL is the page address and nothing else. */
export function stripTrackingParams(url: string): string {
  try {
    const u = new URL(url);
    for (const key of [...u.searchParams.keys()]) if (TRACKING_PARAM.test(key)) u.searchParams.delete(key);
    u.hash = "";
    return u.toString();
  } catch {
    return url;
  }
}

/** "2. Can I use Tally?" -> "Can I use Tally?"; "Q3: Why?" -> "Why?". "5 ways to save" and "2024 guide" are left alone. */
export function stripLeadingNumber(text: string): string {
  return text.replace(/^\s*(?:(?:q(?:uestion)?|step|faq)\s*)?\d{1,2}\s*[.):]\s+/i, "").trim();
}

const NOISE_HEADINGS = new Set(
  [
    "introduction", "conclusion", "conclusions", "summary", "final thoughts", "faq", "faqs", "frequently asked questions",
    "table of contents", "contents", "related posts", "related articles", "related reading", "recommended reading",
    "you may also like", "leave a reply", "leave a comment", "comments", "share this", "share this post", "about the author",
    "about us", "contact us", "get in touch", "subscribe", "newsletter", "subscribe to our newsletter", "search", "menu",
    "navigation", "recent posts", "popular posts", "categories", "tags", "references", "sources", "disclaimer",
  ].map(normalizeForMatch),
);

/** Generic page furniture that says nothing about what a competitor covers. */
export const isNoiseHeading = (text: string): boolean => NOISE_HEADINGS.has(normalizeForMatch(text));

/** The headings a model should see for one page: numbering removed, furniture dropped, repeats removed, capped. */
export function promptHeadings(headings: Heading[], max: number): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const h of headings) {
    const text = stripLeadingNumber(h.text);
    const key = normalizeForMatch(text);
    if (text.length < 3 || !key || seen.has(key) || isNoiseHeading(text)) continue;
    seen.add(key);
    out.push(text);
    if (out.length >= max) break;
  }
  return out;
}

/**
 * A key fact must read as a statement: at least 5 words, not a question, and not a bare list of nouns
 * ("accounting, inventory, sales, purchasing"). It is still checked word for word against its source elsewhere.
 */
export function isUsableFact(quote: string): boolean {
  const text = quote.trim();
  if (!text || text.endsWith("?")) return false;
  if ((text.match(/\S+/g)?.length ?? 0) < 5) return false;
  const parts = text.split(",").map((p) => p.trim()).filter(Boolean);
  if (parts.length >= 3 && parts.every((p) => (p.match(/\S+/g)?.length ?? 0) <= 2)) return false;
  return true;
}

/** Sites that are video or social feeds: their pages have no article headings worth reading. */
const NON_ARTICLE_SITES = new Set(["youtube.com", "youtu.be", "facebook.com", "instagram.com", "tiktok.com", "pinterest.com", "x.com", "twitter.com"]);
export const isNonArticleSite = (siteKey: string): boolean => NON_ARTICLE_SITES.has(siteKey);