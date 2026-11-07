import { XMLParser } from "fast-xml-parser";
import { PoliteHttp } from "@/tools/http/polite";
import { FeedItem, type FeedReader, type FeedResult } from "./types";

const MAX_ITEMS = 100;
// Titles are kept as raw inner text (stopNodes) so mixed text and inline tags keep their order; cleanText does the rest.
const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_", parseTagValue: false, trimValues: true, processEntities: true, stopNodes: ["*.title"] });
const asArray = <T>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

/** Feed text is untrusted: strip tags and control characters, collapse spaces, cap the length. */
function flattenText(v: unknown, depth = 0): string {
  if (typeof v === "string") return v;
  if (depth > 4 || v === null || typeof v !== "object") return "";
  return Object.entries(v as Record<string, unknown>)
    .filter(([k]) => !k.startsWith("@_"))
    .map(([, child]) => flattenText(child, depth + 1))
    .join(" ");
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

export function cleanText(raw: unknown, max = 200): string {
  return flattenText(raw)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    // Decode first, then strip tags, so escaped markup (&lt;b&gt;) is removed too.
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
      if (e.startsWith("#x") || e.startsWith("#X")) return String.fromCodePoint(parseInt(e.slice(2), 16) || 32);
      if (e.startsWith("#")) return String.fromCodePoint(parseInt(e.slice(1), 10) || 32);
      return ENTITIES[e.toLowerCase()] ?? m;
    })
    .replace(/<[^>]*>/g, " ")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

const toDate = (v: unknown): Date | undefined => {
  if (typeof v !== "string") return undefined;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? undefined : d;
};

/** RSS 2.0 and Atom. Titles, links and dates only. */
export function parseFeedXml(xml: string): FeedResult["items"] {
  const doc = parser.parse(xml) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const out: FeedResult["items"] = [];
  const push = (title: unknown, link: unknown, date: unknown) => {
    if (out.length >= MAX_ITEMS) return;
    const publishedAt = toDate(date);
    const parsed = FeedItem.safeParse({ title: cleanText(title), link, ...(publishedAt ? { publishedAt } : {}) });
    if (parsed.success && parsed.data.title) out.push(parsed.data);
  };
  for (const item of asArray(doc.rss?.channel?.item as unknown[] | undefined) as Array<Record<string, unknown>>) {
    push(item.title, typeof item.link === "string" ? item.link : undefined, item.pubDate ?? item["dc:date"]);
  }
  for (const entry of asArray(doc.feed?.entry as unknown[] | undefined) as Array<Record<string, any>>) { // eslint-disable-line @typescript-eslint/no-explicit-any
    const links = asArray(entry.link as unknown[] | undefined) as Array<Record<string, string> | string>;
    const alt = links.find((l) => typeof l === "object" && (l["@_rel"] === undefined || l["@_rel"] === "alternate"));
    push(entry.title, typeof alt === "object" ? alt["@_href"] : undefined, entry.published ?? entry.updated);
  }
  return out;
}

export class HttpFeedReader implements FeedReader {
  constructor(private readonly http: PoliteHttp) {}

  async readFeed(url: string): Promise<FeedResult> {
    const res = await this.http.getText(url, { accept: "application/rss+xml,application/atom+xml,application/xml;q=0.9,*/*;q=0.5" });
    return { source: url as FeedResult["source"], items: parseFeedXml(res.text) };
  }
}
