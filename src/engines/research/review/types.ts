import type { ReviewReason, ReviewSnapshot, ReviewStratum, ReviewVerdict, TopicReviewDoc } from "@/schemas";

/** One row offered to the reviewer. Blind on purpose: no model relevance, no score. */
export type ReviewItem = {
  topicId: string;
  runId: string;
  stratum: ReviewStratum;
  keyword: string;
  angle: string;
  intent: string;
  /** Top organic domains from the stored SERP evidence ("" when none). */
  topDomains: string;
  snapshot: ReviewSnapshot;
};

/** A judgement ready to be stored. */
export type ReviewInput = {
  topicId: string;
  runId: string;
  runKey: string;
  reviewer: string;
  verdict: ReviewVerdict;
  reason?: ReviewReason | undefined;
  note?: string | undefined;
  stratum: ReviewStratum;
  snapshot: ReviewSnapshot;
};

export type UpsertCounts = { inserted: number; changed: number; unchanged: number };

/** Implemented by `MongoReviewStore` (lib/db) and the in-memory twin used by tests. */
export interface ReviewStore {
  upsertReviews(inputs: ReviewInput[], now: Date): Promise<UpsertCounts>;
  listReviews(filter?: { runId?: string }): Promise<TopicReviewDoc[]>;
}
