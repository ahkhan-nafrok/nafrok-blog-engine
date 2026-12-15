import { z } from "zod";
import { SiteId } from "../common";
import { SeoDraft } from "./draft";

const https = z.url({ protocol: /^https$/, hostname: z.regexes.domain });

/**
 * Documents Engine 3 owns (design v3, sections 6 and 7). Defined now so collections and indexes are fixed;
 * the code that writes them arrives in phases E3-2 and E3-3.
 */
const articleId = z.string().regex(/^art_[0-9a-f-]{36}$/);
const slug = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).max(80);
const rev = z.number().int().positive();

export const SeoStatus = z.enum(["preparing", "ready", "held", "failed"]);
export type SeoStatus = z.infer<typeof SeoStatus>;

export const SeoReport = z.object({
  id: z.string(),
  severity: z.enum(["info", "warn", "action"]),
  finding: z.string(),
  suggestion: z.string().optional(),
});
export type SeoReport = z.infer<typeof SeoReport>;

export const PublishBlocker = z.enum(["image_missing", "link_unverified", "author_url_missing", "publisher_logo_missing", "writing_pack_placeholder"]);
export type PublishBlocker = z.infer<typeof PublishBlocker>;

const social = z.object({ title: z.string(), description: z.string(), type: z.string().optional(), url: https.optional(), siteName: z.string().optional(), card: z.string().optional() });

/** Immutable: every generated version and every edit is a new row. */
export const SeoPacketDoc = z.object({
  _id: z.string().regex(/^seo_[0-9a-f-]{36}$/),
  siteId: SiteId,
  articleId,
  topicId: z.string().min(1),
  articleRevision: rev,
  packetVersion: rev,
  seoRevision: rev,
  source: z.enum(["engine3", "human"]),
  /** The raw model answer this packet came from (kept so removing one of your overrides brings back the GENERATED value). */
  modelDraft: SeoDraft.optional(),
  inputHash: z.string().min(16),
  titleTag: z.string().min(1),
  titleOptions: z.array(z.string()),
  metaDescription: z.string().min(1),
  slug,
  canonicalUrl: https,
  robots: z.string(),
  language: z.string(),
  openGraph: social,
  twitter: social,
  author: z.object({ type: z.enum(["Person", "Organization"]), name: z.string(), jobTitle: z.string().optional(), url: https.optional() }),
  publisher: z.object({ name: z.string(), url: https, logoUrl: https.optional() }),
  category: z.string(),
  tags: z.array(z.string()),
  jsonLd: z.array(z.record(z.string(), z.unknown())),
  imageSpec: z.object({ required: z.boolean(), brief: z.string(), suggestedAlt: z.string(), ratios: z.array(z.string()) }),
  keywords: z.object({ primary: z.string(), secondary: z.array(z.string()) }),
  questions: z.array(z.object({ question: z.string(), coverage: z.enum(["heading", "mentioned", "missing"]) })),
  faq: z.array(z.object({ question: z.string(), answer: z.string() })),
  relatedLinks: z.array(z.object({ id: z.string(), title: z.string(), url: https, status: z.enum(["placeholder", "live"]) })),
  reports: z.array(SeoReport),
  checks: z.object({ passed: z.boolean(), failures: z.array(z.object({ id: z.string(), message: z.string() })), warnings: z.array(z.string()) }),
  publishBlockers: z.array(PublishBlocker),
  ruleVersions: z.record(z.string(), z.number().int()),
  models: z.array(z.string()),
  tokens: z.object({ input: z.number().int().min(0), output: z.number().int().min(0) }),
  costUsd: z.number().min(0),
  createdAt: z.date(),
});
export type SeoPacketDoc = z.infer<typeof SeoPacketDoc>;

/** One per article: the mutable pointer. "Stale" is derived by comparing articleRevision with the article's currentRevision. */
export const SeoStateDoc = z.object({
  _id: z.string(),
  siteId: SiteId,
  articleId,
  articleRevision: rev,
  status: SeoStatus,
  currentPacketId: z.string().optional(),
  /** The run that holds the claim while status is "preparing". */
  runId: z.string().optional(),
  /** How many times a run holding the claim died and was taken over. At the limit the article stops looping and waits for you. */
  crashes: z.number().int().min(0).optional(),
  /** Automatic retries of a temporary failure for this revision, in a row. */
  retries: z.number().int().min(0).optional(),
  /** The claiming run was a "Regenerate". Its failure is never retried by itself: that would bring back an older packet. */
  salted: z.boolean().optional(),
  failure: z.object({ kind: z.string(), reason: z.string().max(400), at: z.date() }).optional(),
  history: z.array(z.object({ status: SeoStatus, at: z.date(), by: z.enum(["system", "admin"]), note: z.string().max(400).optional() })),
  createdAt: z.date(),
  updatedAt: z.date(),
});
export type SeoStateDoc = z.infer<typeof SeoStateDoc>;

export const OverrideField = z.enum(["titleTag", "metaDescription", "slug", "primaryKeyword", "secondaryKeywords", "category", "tags", "socialTitle", "socialDescription", "relatedLinks"]);
export type OverrideField = z.infer<typeof OverrideField>;

export const SeoOverrideDoc = z.object({
  _id: z.string(),
  siteId: SiteId,
  articleId,
  field: OverrideField,
  value: z.union([z.string(), z.array(z.string())]),
  setAtArticleRevision: rev,
  updatedAt: z.date(),
});
export type SeoOverrideDoc = z.infer<typeof SeoOverrideDoc>;

/** `_id` is "<siteId>:<slug>", so the database itself refuses a duplicate slug. */
export const SeoSlugDoc = z.object({
  _id: z.string(),
  siteId: SiteId,
  slug,
  articleId,
  /** True for the one slug an article currently uses. Old published slugs stay as rows with active=false for redirects. */
  active: z.boolean(),
  state: z.enum(["reserved", "frozen"]),
  createdAt: z.date(),
});
export type SeoSlugDoc = z.infer<typeof SeoSlugDoc>;

export const SeoSettingsDoc = z.object({ _id: z.string(), siteId: SiteId, paused: z.boolean(), updatedAt: z.date(), updatedBy: z.string() });
export type SeoSettingsDoc = z.infer<typeof SeoSettingsDoc>;
