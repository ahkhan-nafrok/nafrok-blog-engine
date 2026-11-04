import { z } from "zod";

/** Marker stored instead of a number we do not have. A model is never a source of numbers. */
export const NOT_MEASURED = "not measured" as const;

export const SiteId = z
  .string()
  .min(1)
  .max(40)
  .regex(/^[a-z0-9-]+$/, "lowercase letters, digits and hyphens only");

export const TopicType = z.enum([
  "evergreen",
  "trending",
  "regulatory",
  "customer-question",
  "search-console",
]);
export type TopicType = z.infer<typeof TopicType>;

export const Intent = z.enum(["informational", "commercial", "transactional", "navigational"]);
export type Intent = z.infer<typeof Intent>;

export const FunnelStage = z.enum(["awareness", "consideration", "decision"]);
export type FunnelStage = z.infer<typeof FunnelStage>;

/**
 * Topic lifecycle. `label_failed` is added to the list in file 03 (B4) because step A6 needs it.
 * Only topics that SURVIVED screening live in `topics`; screened-out candidates live in `screenings`.
 */
export const TopicStatus = z.enum([
  "candidate",
  "label_failed",
  "shortlisted",
  "approved",
  "brief_ready",
  "queued",
  "written",
  "published",
  "rejected",
  "deferred",
  "expired",
]);
export type TopicStatus = z.infer<typeof TopicStatus>;

/** Where a candidate came from. "Independent source types" (score + Q8) are counted over this enum. */
export const SourceKind = z.enum([
  "seed",
  "serp_related",
  "serp_paa",
  "competitor_sitemap",
  "feed",
  "search_console",
  "manual_note",
]);
export type SourceKind = z.infer<typeof SourceKind>;

export const EvidenceKind = z.enum([
  "serp_top_domains",
  "serp_features",
  "search_console_impressions",
  "keyword_planner_range",
  "bing_note",
  "trends_note",
  "feed_item",
  "competitor_page",
  "other",
]);

/** A metric value is either a real number/text WITH a source, or the explicit "not measured". */
export const Evidence = z.object({
  kind: EvidenceKind,
  value: z.union([z.string(), z.number()]),
  source: z.string().min(1),
  retrievedAt: z.date(),
});
export type Evidence = z.infer<typeof Evidence>;

export const SourceRef = z.object({
  kind: SourceKind,
  name: z.string().min(1),
  url: z.url().optional(),
  /** The seed phrase this candidate grew from (serp_related and serp_paa sources). */
  seedPhrase: z.string().min(1).optional(),
  /** Priority 1..5 copied from the seed, so yield can be reported per priority. */
  priority: z.number().int().min(1).max(5).optional(),
  seenAt: z.date(),
});
export type SourceRef = z.infer<typeof SourceRef>;

/** Human or system status change, appended to `statusHistory`. */
export const StatusChange = z.object({
  from: TopicStatus.nullable(),
  to: TopicStatus,
  at: z.date(),
  by: z.enum(["system", "admin"]),
  note: z.string().optional(),
});
export type StatusChange = z.infer<typeof StatusChange>;
