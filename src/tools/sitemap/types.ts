import { z } from "zod";

export const SitemapUrl = z.object({ loc: z.url(), lastmod: z.date().optional() });
export const SitemapResult = z.object({ source: z.url(), urls: z.array(SitemapUrl) });
export type SitemapResult = z.infer<typeof SitemapResult>;

/** Must respect robots.txt, rate limits and size limits from limits.json (webFetch). */
export interface SitemapReader {
  readSitemap(url: string): Promise<SitemapResult>;
}
