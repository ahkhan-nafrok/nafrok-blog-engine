import { z } from "zod";
import { Intent, SourceKind, TopicStatus } from "./common";

/**
 * A human judgement on ONE topic, kept apart from the editorial decision (approve / reject / defer).
 * "Relevant" answers: would this be a useful topic for a NAFROK reader? A relevant topic can still be deferred.
 * This log is the evidence for trusting (or tuning) the model's relevance rating. It never changes a topic.
 */
export const ReviewVerdict = z.enum(["relevant", "not_relevant", "unsure"]);
export type ReviewVerdict = z.infer<typeof ReviewVerdict>;

/** Why a topic was judged not relevant. Reasons point at the fix: deny terms, heavy domains, seeds. */
export const ReviewReason = z.enum([
  "off_topic",
  "wrong_audience",
  "too_generic",
  "too_competitive",
  "duplicate_theme",
  "other",
]);
export type ReviewReason = z.infer<typeof ReviewReason>;

/** Which group a reviewed row was drawn from. The two samples check what the shortlist leaves out. */
export const ReviewStratum = z.enum(["shortlist", "low_relevance_sample", "missed_cut_sample"]);
export type ReviewStratum = z.infer<typeof ReviewStratum>;

/** The model's and the engine's view of the topic when it was first reviewed (never rewritten later). */
export const ReviewSnapshot = z.object({
  displayKeyword: z.string().min(1),
  relevance: z.number().int().min(1).max(5).optional(),
  intent: Intent.optional(),
  score: z.number().min(0).max(100).optional(),
  /** true when the topic had real SERP evidence (a competition proxy). */
  measured: z.boolean(),
  /** Seed phrase the topic grew from, or its own id. */
  cluster: z.string().min(1),
  sourceKinds: z.array(SourceKind),
  topicStatus: TopicStatus,
  configVersions: z.record(z.string(), z.number().int()),
});
export type ReviewSnapshot = z.infer<typeof ReviewSnapshot>;

export const ReviewChange = z.object({
  verdict: ReviewVerdict,
  reason: ReviewReason.optional(),
  note: z.string().optional(),
  /** When this earlier judgement was last written. */
  at: z.date(),
});
export type ReviewChange = z.infer<typeof ReviewChange>;

/** One document per (topic, reviewer). `_id` is `rev_<topicId>__<reviewer>`, so an import can be repeated safely. */
export const TopicReviewDoc = z.object({
  _id: z.string(),
  siteId: z.string().min(1).max(40),
  topicId: z.string().min(1),
  runId: z.string().min(1),
  runKey: z.string().min(1),
  reviewer: z.string().regex(/^[a-z0-9-]{1,40}$/),
  verdict: ReviewVerdict,
  reason: ReviewReason.optional(),
  note: z.string().max(500).optional(),
  stratum: ReviewStratum,
  snapshot: ReviewSnapshot,
  /** Earlier judgements, oldest first, appended only when the verdict, reason, note or stratum changes. */
  changes: z.array(ReviewChange).default([]),
  reviewedAt: z.date(),
  updatedAt: z.date(),
});
export type TopicReviewDoc = z.infer<typeof TopicReviewDoc>;
