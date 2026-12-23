import { z } from "zod";

/**
 * The ONLY place Engine 4 states what it expects from Engine 2 (articles) and Engine 3 (SEO) records.
 * These are Engine 4's own schemas listing just the fields it reads; unknown fields are ignored, so upstream may add
 * fields freely. If upstream renames or retypes one of these, this file and tests/unit/pub-contract.test.ts show it.
 */
const https = z.url({ protocol: /^https$/, hostname: z.regexes.domain });
const rev = z.number().int().positive();

export const ArticleView = z.object({
  _id: z.string().min(1),
  siteId: z.string().min(1),
  /** Kept as text: a new upstream status must not break parsing. Only "drafted" is acted on. */
  status: z.string().min(1),
  currentRevision: z.number().int().min(0),
});
export type ArticleView = z.infer<typeof ArticleView>;

export const RevisionView = z.object({
  articleId: z.string().min(1),
  revision: rev,
  title: z.string().min(1),
  summary: z.string().min(1),
  bodyMarkdown: z.string().min(1),
  wordCount: z.number().int().min(0),
  sourcesUsed: z.array(z.object({ url: z.string().min(1), title: z.string().optional() })),
  checks: z.object({ notes: z.array(z.string()) }).optional(),
});
export type RevisionView = z.infer<typeof RevisionView>;

export const SeoStateView = z.object({
  _id: z.string().min(1),
  articleId: z.string().min(1),
  articleRevision: rev,
  /** Text, not an enum: a new Engine 3 status must not break parsing. Only "ready" is acted on. */
  status: z.string().min(1),
  currentPacketId: z.string().optional(),
});
export type SeoStateView = z.infer<typeof SeoStateView>;

const social = z.object({ title: z.string().min(1), description: z.string().min(1), type: z.string().optional(), url: https.optional(), siteName: z.string().optional(), card: z.string().optional() });

export const PacketView = z.object({
  _id: z.string().min(1),
  articleId: z.string().min(1),
  articleRevision: rev,
  titleTag: z.string().min(1),
  metaDescription: z.string().min(1),
  slug: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).max(80),
  canonicalUrl: https,
  robots: z.string().min(1),
  language: z.string().min(2),
  openGraph: social,
  twitter: social,
  author: z.object({ type: z.enum(["Person", "Organization"]), name: z.string().min(1), jobTitle: z.string().optional(), url: https.optional() }),
  publisher: z.object({ name: z.string().min(1), url: https, logoUrl: https.optional() }),
  category: z.string().min(1),
  tags: z.array(z.string()),
  jsonLd: z.array(z.record(z.string(), z.unknown())),
  imageSpec: z.object({ brief: z.string(), suggestedAlt: z.string() }),
  faq: z.array(z.object({ question: z.string(), answer: z.string() })),
  relatedLinks: z.array(z.object({ id: z.string(), title: z.string(), url: https, status: z.string() })),
  checks: z.object({ passed: z.boolean(), failures: z.array(z.object({ id: z.string(), message: z.string() })), warnings: z.array(z.string()) }),
  /** Engine 3's own list, shown for transparency. Engine 4 recomputes everything itself. */
  publishBlockers: z.array(z.string()),
  createdAt: z.date(),
});
export type PacketView = z.infer<typeof PacketView>;

export type PublishInput = { article: ArticleView; revision: RevisionView; seoState: SeoStateView; packet: PacketView };
