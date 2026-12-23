import type { PubConfig } from "@/lib/config/engine-4";
import type { PubPostDoc } from "@/schemas/publish/store";

export const xmlEscape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

/** Removes characters XML 1.0 forbids (control characters other than tab, line feed and carriage return). */
const clean = (s: string) => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "");
const esc = (s: string) => xmlEscape(clean(s));

export const blogUrl = (c: PubConfig) => `${c.site.baseUrl.replace(/\/+$/, "")}${c.presentation.blogPath}`;

export function buildRss(config: PubConfig, posts: PubPostDoc[]): string {
  const blog = blogUrl(config);
  const items = posts.map(
    (p) =>
      `<item><title>${esc(p.title)}</title><link>${esc(p.canonicalUrl)}</link><guid isPermaLink="true">${esc(p.canonicalUrl)}</guid><pubDate>${p.publishedAt.toUTCString()}</pubDate><description>${esc(p.description)}</description><category>${esc(p.categoryName)}</category></item>`,
  );
  const last = posts.reduce<Date | null>((m, p) => (!m || p.modifiedAt > m ? p.modifiedAt : m), null);
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel>',
    `<title>${esc(config.presentation.rss.title)}</title><link>${esc(blog)}</link><description>${esc(config.presentation.rss.description)}</description><language>${esc(config.site.locale)}</language>`,
    `<atom:link href="${esc(`${blog}/rss.xml`)}" rel="self" type="application/rss+xml"/>`,
    ...(last ? [`<lastBuildDate>${last.toUTCString()}</lastBuildDate>`] : []),
    ...items,
    "</channel></rss>",
  ].join("\n");
}

export type SitemapData = { blogIndex: { loc: string; lastmod: string | null }; entries: Array<{ loc: string; lastmod: string }> };

export function buildSitemap(config: PubConfig, posts: PubPostDoc[]): SitemapData {
  const last = posts.reduce<Date | null>((m, p) => (!m || p.modifiedAt > m ? p.modifiedAt : m), null);
  return { blogIndex: { loc: blogUrl(config), lastmod: last ? last.toISOString() : null }, entries: posts.map((p) => ({ loc: p.canonicalUrl, lastmod: p.modifiedAt.toISOString() })) };
}
