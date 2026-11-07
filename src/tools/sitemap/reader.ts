import { XMLParser } from "fast-xml-parser";
import { PoliteHttp } from "@/tools/http/polite";
import { SitemapUrl, type SitemapReader, type SitemapResult } from "./types";

const MAX_URLS = 5000;
const MAX_CHILD_SITEMAPS = 5;

const parser = new XMLParser({ ignoreAttributes: true, parseTagValue: false, trimValues: true, processEntities: true });

const asArray = <T>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

/** Parses one sitemap XML document. Returns child sitemap locations (for an index) and page URLs. Invalid entries are skipped. */
export function parseSitemapXml(xml: string): { children: string[]; urls: SitemapResult["urls"] } {
  const doc = parser.parse(xml) as { urlset?: { url?: unknown }; sitemapindex?: { sitemap?: unknown } };
  const children = asArray(doc.sitemapindex?.sitemap as Array<{ loc?: string }> | { loc?: string } | undefined)
    .map((s) => s.loc)
    .filter((l): l is string => typeof l === "string");
  const urls: SitemapResult["urls"] = [];
  for (const u of asArray(doc.urlset?.url as Array<{ loc?: string; lastmod?: string }> | { loc?: string; lastmod?: string } | undefined)) {
    if (urls.length >= MAX_URLS) break;
    const lastmod = u.lastmod ? new Date(u.lastmod) : undefined;
    const parsed = SitemapUrl.safeParse({
      loc: u.loc,
      ...(lastmod && !Number.isNaN(lastmod.getTime()) ? { lastmod } : {}),
    });
    if (parsed.success) urls.push(parsed.data);
  }
  return { children, urls };
}

export class HttpSitemapReader implements SitemapReader {
  constructor(private readonly http: PoliteHttp) {}

  async readSitemap(url: string): Promise<SitemapResult> {
    const first = await this.http.getText(url, { accept: "application/xml,text/xml;q=0.9,*/*;q=0.5" });
    const top = parseSitemapXml(first.text);
    const urls = [...top.urls];
    // One level of sitemap index only; compressed (.gz) children are skipped.
    for (const child of top.children.filter((c) => !c.endsWith(".gz")).slice(0, MAX_CHILD_SITEMAPS)) {
      if (urls.length >= MAX_URLS) break;
      try {
        const res = await this.http.getText(child, { accept: "application/xml,text/xml;q=0.9,*/*;q=0.5" });
        urls.push(...parseSitemapXml(res.text).urls.slice(0, MAX_URLS - urls.length));
      } catch {
        // A failing child sitemap must not lose the others.
      }
    }
    return { source: url as SitemapResult["source"], urls };
  }
}
