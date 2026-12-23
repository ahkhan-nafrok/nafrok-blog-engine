import { z } from "zod";
import { SiteId } from "../common";
import { SnapshotContent } from "./snapshot";

const articleId = z.string().regex(/^art_[0-9a-f-]{36}$/);

export const PubStatus = z.enum(["draft", "approved", "scheduled", "publishing", "held"]);
export type PubStatus = z.infer<typeof PubStatus>;

export const Acknowledgement = z.object({ id: z.string(), reason: z.string().min(5).max(300) });
export type Acknowledgement = z.infer<typeof Acknowledgement>;

export const Approval = z.object({
  at: z.date(),
  by: z.string(),
  articleRevision: z.number().int().positive(),
  packetId: z.string(),
  imageId: z.string(),
  altText: z.string(),
  contentHash: z.string().min(32),
  bylineConfirmed: z.literal(true),
  acknowledged: z.array(Acknowledgement),
});
export type Approval = z.infer<typeof Approval>;

export const PubLive = z.object({
  state: z.enum(["live", "unpublished"]),
  version: z.number().int().positive(),
  snapshotId: z.string(),
  articleRevision: z.number().int().positive(),
  packetId: z.string(),
  slug: z.string(),
  contentHash: z.string(),
  firstPublishedAt: z.date(),
  lastPublishedAt: z.date(),
  unpublishedAt: z.date().optional(),
});
export type PubLive = z.infer<typeof PubLive>;

export const PubStateDoc = z.object({
  _id: z.string(),
  siteId: SiteId,
  articleId,
  status: PubStatus,
  imageId: z.string().optional(),
  alt: z.object({ text: z.string(), confirmed: z.boolean() }).optional(),
  approval: Approval.optional(),
  publishAt: z.date().optional(),
  runId: z.string().optional(),
  crashes: z.number().int().min(0).optional(),
  failure: z.object({ kind: z.string(), reason: z.string().max(400), at: z.date() }).optional(),
  live: PubLive.optional(),
  history: z.array(z.object({ event: z.string(), at: z.date(), by: z.string(), note: z.string().max(400).optional() })),
  createdAt: z.date(),
  updatedAt: z.date(),
});
export type PubStateDoc = z.infer<typeof PubStateDoc>;

export const pubStateId = (siteId: string, articleId: string) => `${siteId}:${articleId}`;

export const PubImageDoc = z.object({
  _id: z.string().regex(/^img_[0-9a-f-]{36}$/),
  siteId: SiteId,
  articleId,
  publicId: z.string().min(1),
  version: z.number().int().positive(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  bytes: z.number().int().positive(),
  format: z.string(),
  createdAt: z.date(),
});
export type PubImageDoc = z.infer<typeof PubImageDoc>;

export const PubSnapshotDoc = z.object({
  _id: z.string(),
  siteId: SiteId,
  articleId,
  version: z.number().int().positive(),
  contentHash: z.string().min(32),
  content: SnapshotContent,
  approvedBy: z.string(),
  approvedAt: z.date(),
  createdAt: z.date(),
});
export type PubSnapshotDoc = z.infer<typeof PubSnapshotDoc>;
export const snapshotId = (articleIdValue: string, version: number) => `pst_${articleIdValue}_${version}`;

/** Live index the public API reads. `_id` is "<siteId>:<slug>", so the database itself refuses a second owner of a slug. */
export const PubPostDoc = z.object({
  _id: z.string(),
  siteId: SiteId,
  articleId,
  slug: z.string(),
  canonicalUrl: z.string(),
  state: z.enum(["live", "gone"]),
  snapshotId: z.string(),
  version: z.number().int().positive(),
  title: z.string(),
  description: z.string(),
  categoryId: z.string(),
  categoryName: z.string(),
  tags: z.array(z.string()),
  cardImageUrl: z.string(),
  imageAlt: z.string(),
  readingMinutes: z.number().int().positive(),
  publishedAt: z.date(),
  modifiedAt: z.date(),
  goneAt: z.date().optional(),
});
export type PubPostDoc = z.infer<typeof PubPostDoc>;
export const postKey = (siteId: string, slug: string) => `${siteId}:${slug}`;

export const PubSettingsDoc = z.object({ _id: z.string(), siteId: SiteId, paused: z.boolean(), updatedAt: z.date(), updatedBy: z.string() });
export type PubSettingsDoc = z.infer<typeof PubSettingsDoc>;
export const pubSettingsId = (siteId: string) => `pub-settings:${siteId}`;
