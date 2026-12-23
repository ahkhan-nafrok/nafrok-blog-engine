import type { PubConfig } from "@/lib/config/engine-4";
import type { PubImageDoc } from "@/schemas/publish/store";
import type { SnapshotContent } from "@/schemas/publish/snapshot";
import type { PublishInput } from "./contract";
import { sha256 } from "./hash";
import { buildHead } from "./headtags";
import { imageUrls } from "./images";
import { finalJsonLd } from "./jsonld";
import { headingsOf, humanise, readingMinutes } from "./markdown";
import { isoWithOffset } from "./time";

export type BuildArgs = {
  config: PubConfig;
  cloudName: string;
  input: PublishInput;
  image: PubImageDoc;
  alt: string;
  /** null while building the candidate for the approval fingerprint; real dates when a post is published. */
  dates: { publishedAt: Date; modifiedAt: Date } | null;
};

const httpUrl = (u: string) => /^https?:\/\//i.test(u);

/**
 * Builds exactly what the public gets, from the saved article revision, the saved SEO packet and the image. Nothing is
 * invented: every word and tag comes from those records or from Engine 4's presentation config.
 */
export function buildSnapshot(a: BuildArgs): SnapshotContent {
  const { config, input, image } = a;
  const { revision, packet } = input;
  const pres = config.presentation;
  const dates = a.dates ? { publishedAt: isoWithOffset(a.dates.publishedAt, pres.utcOffset), modifiedAt: isoWithOffset(a.dates.modifiedAt, pres.utcOffset) } : null;

  const urls = imageUrls({ cloudName: a.cloudName, publicId: image.publicId, version: image.version }, pres.images);
  const blogPosting = packet.jsonLd.find((b) => b["@type"] === "BlogPosting");
  const categoryName = typeof blogPosting?.articleSection === "string" && blogPosting.articleSection.trim() ? blogPosting.articleSection : humanise(packet.category);
  const tags = packet.tags.map((id) => ({ id, label: humanise(id) }));
  const sameAs = pres.author.sameAs;

  const head = buildHead({
    titleTag: packet.titleTag,
    description: packet.metaDescription,
    robots: packet.robots,
    canonicalUrl: packet.canonicalUrl,
    siteName: packet.openGraph.siteName ?? config.site.siteName,
    locale: pres.locale,
    author: { name: packet.author.name, url: packet.author.url },
    og: { title: packet.openGraph.title, description: packet.openGraph.description },
    twitter: { card: packet.twitter.card ?? "summary_large_image", title: packet.twitter.title, description: packet.twitter.description, site: pres.twitter.site, creator: pres.twitter.creator },
    facebookAppId: pres.facebookAppId,
    section: categoryName,
    tags: tags.map((t) => t.label),
    image: { socialUrl: urls.social, width: pres.images.social.width, height: pres.images.social.height, alt: a.alt },
    dates,
  });

  return {
    schemaVersion: 1,
    siteId: config.site.siteId,
    articleId: input.article._id,
    articleRevision: revision.revision,
    packetId: packet._id,
    slug: packet.slug,
    canonicalUrl: packet.canonicalUrl,
    title: revision.title,
    summary: revision.summary,
    bodyMarkdown: revision.bodyMarkdown,
    headings: headingsOf(revision.bodyMarkdown),
    faq: packet.faq.map((f) => ({ question: f.question, answer: f.answer })),
    sources: revision.sourcesUsed.filter((s) => httpUrl(s.url)).map((s) => ({ title: s.title?.trim() || s.url, url: s.url })),
    wordCount: revision.wordCount,
    readingMinutes: readingMinutes(revision.wordCount, pres.readingWordsPerMinute),
    category: { id: packet.category, name: categoryName },
    tags,
    image: { imageId: image._id, alt: a.alt, width: image.width, height: image.height, urls: { hero: urls.hero, card: urls.card, social: urls.social } },
    author: { type: packet.author.type, name: packet.author.name, ...(packet.author.jobTitle ? { jobTitle: packet.author.jobTitle } : {}), ...(packet.author.url ? { url: packet.author.url } : {}), sameAs },
    authorLinks: pres.authorLinks.map((l) => ({ label: l.label, url: l.url })),
    publisher: { name: packet.publisher.name, url: packet.publisher.url, ...(packet.publisher.logoUrl ? { logoUrl: packet.publisher.logoUrl } : {}) },
    relatedLinks: packet.relatedLinks.filter((l) => l.status === "live").map((l) => ({ title: l.title, url: l.url })),
    head,
    jsonLd: finalJsonLd({ blocks: packet.jsonLd, imageUrls: urls.jsonLd, sameAs, dates }),
    dates,
  };
}

/** The approval fingerprint: the dateless snapshot, hashed. Any change a reader could notice changes it. */
export function contentHashOf(a: Omit<BuildArgs, "dates">): string {
  return sha256(buildSnapshot({ ...a, dates: null }));
}
