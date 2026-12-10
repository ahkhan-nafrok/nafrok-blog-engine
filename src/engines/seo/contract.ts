import { z } from "zod";

/**
 * The ONLY place Engine 3 states what it expects from Engine 1 and Engine 2 records (design v3, section 3).
 * These are Engine 3's own schemas, listing just the fields it reads; unknown fields are ignored, so upstream may add
 * fields freely. If upstream renames or retypes one of these, this file and tests/unit/seo-contract.test.ts show it.
 */
const rev = z.number().int().positive();

export const ArticleView = z.object({
  _id: z.string().min(1),
  siteId: z.string().min(1),
  topicId: z.string().min(1),
  /** Kept as text: a new upstream status must not break parsing. Only "drafted" is acted on. */
  status: z.string().min(1),
  currentRevision: z.number().int().min(0),
  packetVersion: rev,
  insight: z.string().optional(),
  outline: z.object({ sections: z.array(z.object({ heading: z.string(), kind: z.string() })) }).optional(),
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
  claimsToVerify: z.array(z.string()),
  ctaUsed: z.string(),
  /** Notes Engine 2 wrote about the draft. Read only to notice that the writing pack was a placeholder. */
  checks: z.object({ notes: z.array(z.string()) }).optional(),
});
export type RevisionView = z.infer<typeof RevisionView>;

export const PacketView = z.object({
  topicId: z.string().min(1),
  packetVersion: rev,
  primaryKeyword: z.string().trim().min(1),
  secondaryKeywords: z.array(z.string()),
  relatedQuestions: z.array(z.string()),
  searchIntent: z.string().min(1),
  funnelStage: z.string().min(1),
  targetReader: z.string(),
  topicType: z.string(),
  timeSensitive: z.boolean(),
  expiresAt: z.date().nullish(),
  sources: z.array(z.object({ url: z.string(), title: z.string() })),
  riskFlags: z.array(z.string()),
});
export type PacketView = z.infer<typeof PacketView>;

export type SeoInput = { article: ArticleView; revision: RevisionView; packet: PacketView };
