import { z } from "zod";

const https = z.url({ protocol: /^https$/, hostname: z.regexes.domain });
const link = z.union([https, z.string().regex(/^mailto:/)]);

export const HeadTag = z.discriminatedUnion("tag", [
  z.strictObject({ tag: z.literal("meta"), attrs: z.record(z.string(), z.string()) }),
  z.strictObject({ tag: z.literal("link"), attrs: z.record(z.string(), z.string()) }),
]);
export type HeadTag = z.infer<typeof HeadTag>;

/**
 * Everything the public sees of one post, frozen at publish. `dates` is null while a candidate is built for the approval
 * fingerprint (dates are the one thing that is allowed to differ between approval and publish).
 */
export const SnapshotContent = z.strictObject({
  schemaVersion: z.literal(1),
  siteId: z.string(),
  articleId: z.string(),
  articleRevision: z.number().int().positive(),
  packetId: z.string(),
  slug: z.string(),
  canonicalUrl: https,
  title: z.string(),
  summary: z.string(),
  bodyMarkdown: z.string(),
  headings: z.array(z.strictObject({ level: z.number().int().min(2).max(3), text: z.string(), id: z.string() })),
  faq: z.array(z.strictObject({ question: z.string(), answer: z.string() })),
  sources: z.array(z.strictObject({ title: z.string(), url: z.string() })),
  wordCount: z.number().int().min(0),
  readingMinutes: z.number().int().min(1),
  category: z.strictObject({ id: z.string(), name: z.string() }),
  tags: z.array(z.strictObject({ id: z.string(), label: z.string() })),
  image: z.strictObject({
    imageId: z.string(),
    alt: z.string(),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    urls: z.strictObject({ hero: https, card: https, social: https }),
  }),
  author: z.strictObject({ type: z.enum(["Person", "Organization"]), name: z.string(), jobTitle: z.string().optional(), url: https.optional(), sameAs: z.array(https) }),
  authorLinks: z.array(z.strictObject({ label: z.string(), url: link })),
  publisher: z.strictObject({ name: z.string(), url: https, logoUrl: https.optional() }),
  relatedLinks: z.array(z.strictObject({ title: z.string(), url: https })),
  head: z.strictObject({ title: z.string(), tags: z.array(HeadTag) }),
  jsonLd: z.array(z.record(z.string(), z.unknown())),
  dates: z.strictObject({ publishedAt: z.string(), modifiedAt: z.string() }).nullable(),
});
export type SnapshotContent = z.infer<typeof SnapshotContent>;
