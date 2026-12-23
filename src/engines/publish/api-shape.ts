import type { PubPostDoc, PubSnapshotDoc } from "@/schemas/publish/store";
import { isoWithOffset } from "./time";

/**
 * What the public API returns. Built from an explicit allow-list, field by field, so a new internal field can never
 * leak by being added to a stored document. Dates are ISO 8601 with the site offset (as saved in the snapshot).
 */
export function toSummary(p: PubPostDoc, utcOffset: string) {
  return {
    slug: p.slug,
    canonicalUrl: p.canonicalUrl,
    title: p.title,
    description: p.description,
    category: { id: p.categoryId, name: p.categoryName },
    tags: p.tags,
    image: { url: p.cardImageUrl, alt: p.imageAlt },
    readingMinutes: p.readingMinutes,
    publishedAt: isoWithOffset(p.publishedAt, utcOffset),
    modifiedAt: isoWithOffset(p.modifiedAt, utcOffset),
  };
}
export type PostSummary = ReturnType<typeof toSummary>;

export function toFullPost(s: PubSnapshotDoc) {
  const c = s.content;
  return {
    slug: c.slug,
    canonicalUrl: c.canonicalUrl,
    version: s.version,
    title: c.title,
    summary: c.summary,
    bodyMarkdown: c.bodyMarkdown,
    headings: c.headings,
    faq: c.faq,
    sources: c.sources,
    wordCount: c.wordCount,
    readingMinutes: c.readingMinutes,
    category: c.category,
    tags: c.tags,
    publishedAt: c.dates?.publishedAt ?? null,
    modifiedAt: c.dates?.modifiedAt ?? null,
    image: { alt: c.image.alt, width: c.image.width, height: c.image.height, urls: c.image.urls },
    author: c.author,
    authorLinks: c.authorLinks,
    publisher: c.publisher,
    relatedLinks: c.relatedLinks,
    head: c.head,
    jsonLd: c.jsonLd,
  };
}
export type FullPost = ReturnType<typeof toFullPost>;

export function encodeCursor(p: { publishedAt: Date; slug: string }): string {
  return Buffer.from(`${p.publishedAt.getTime()}|${p.slug}`).toString("base64url");
}

export function decodeCursor(raw: string | null): { publishedAt: Date; slug: string } | null | "invalid" {
  if (!raw) return null;
  const m = /^(\d{10,14})\|([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(Buffer.from(raw, "base64url").toString("utf8"));
  return m ? { publishedAt: new Date(Number(m[1])), slug: m[2]! } : "invalid";
}

export const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
