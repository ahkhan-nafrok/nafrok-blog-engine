import type { AnyBulkWriteOperation, Collection } from "mongodb";
import type { TopicReviewDoc } from "@/schemas";
import { mergeReview, reviewId } from "@/engines/research/review/merge";
import type { ReviewInput, ReviewStore, UpsertCounts } from "@/engines/research/review/types";

/**
 * The only code that writes `topicReviews`. One document per (topic, reviewer); `_id` is deterministic,
 * so importing the same file twice changes nothing. Plain replaceOne by `_id` (no pipelines).
 */
export class MongoReviewStore implements ReviewStore {
  constructor(
    private readonly col: Collection<TopicReviewDoc>,
    private readonly siteId: string,
  ) {}

  async upsertReviews(inputs: ReviewInput[], now: Date): Promise<UpsertCounts> {
    const counts: UpsertCounts = { inserted: 0, changed: 0, unchanged: 0 };
    // Last judgement wins when the same topic appears twice in one call.
    const latest = new Map(inputs.map((i) => [reviewId(i.topicId, i.reviewer), i]));
    if (latest.size === 0) return counts;
    const existing = new Map(
      (await this.col.find({ siteId: this.siteId, _id: { $in: [...latest.keys()] } }).toArray()).map((d) => [d._id, d]),
    );
    const ops: AnyBulkWriteOperation<TopicReviewDoc>[] = [];
    for (const [id, input] of latest) {
      const { doc, change } = mergeReview(existing.get(id) ?? null, input, this.siteId, now);
      counts[change]++;
      if (change === "unchanged") continue;
      const { _id, ...replacement } = doc;
      ops.push({ replaceOne: { filter: { _id, siteId: this.siteId }, replacement, upsert: true } });
    }
    if (ops.length > 0) await this.col.bulkWrite(ops, { ordered: false });
    return counts;
  }

  async listReviews(filter: { runId?: string } = {}): Promise<TopicReviewDoc[]> {
    return this.col
      .find({ siteId: this.siteId, ...(filter.runId ? { runId: filter.runId } : {}) })
      .sort({ updatedAt: -1, _id: 1 })
      .toArray();
  }
}
