import type { TopicReviewDoc } from "@/schemas";
import type { ReviewInput } from "./types";

export const reviewId = (topicId: string, reviewer: string): string => `rev_${topicId}__${reviewer}`;

export type MergeResult = { doc: TopicReviewDoc; change: "inserted" | "changed" | "unchanged" };

/**
 * Pure merge of a new judgement into the stored one (or none). Idempotent: the same input twice is "unchanged".
 * A real change appends the previous judgement to `changes` and keeps the ORIGINAL snapshot, run and reviewedAt,
 * so later reruns or tuning cannot rewrite what the reviewer saw.
 */
export function mergeReview(existing: TopicReviewDoc | null, input: ReviewInput, siteId: string, now: Date): MergeResult {
  if (!existing) {
    return {
      change: "inserted",
      doc: {
        _id: reviewId(input.topicId, input.reviewer),
        siteId,
        topicId: input.topicId,
        runId: input.runId,
        runKey: input.runKey,
        reviewer: input.reviewer,
        verdict: input.verdict,
        ...(input.reason ? { reason: input.reason } : {}),
        ...(input.note ? { note: input.note } : {}),
        stratum: input.stratum,
        snapshot: input.snapshot,
        changes: [],
        reviewedAt: now,
        updatedAt: now,
      },
    };
  }
  const same =
    existing.verdict === input.verdict &&
    existing.reason === input.reason &&
    (existing.note ?? undefined) === (input.note || undefined) &&
    existing.stratum === input.stratum;
  if (same) return { doc: existing, change: "unchanged" };
  const doc: TopicReviewDoc = {
    ...existing,
    verdict: input.verdict,
    stratum: input.stratum,
    changes: [
      ...existing.changes,
      {
        verdict: existing.verdict,
        ...(existing.reason ? { reason: existing.reason } : {}),
        ...(existing.note ? { note: existing.note } : {}),
        at: existing.updatedAt,
      },
    ],
    updatedAt: now,
  };
  if (input.reason) doc.reason = input.reason;
  else delete doc.reason;
  if (input.note) doc.note = input.note;
  else delete doc.note;
  return { change: "changed", doc };
}
