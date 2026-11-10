import type { TopicReviewDoc } from "@/schemas";
import { mergeReview, reviewId } from "@/engines/research/review/merge";
import type { ReviewInput, ReviewStore, UpsertCounts } from "@/engines/research/review/types";

/** In-memory twin of MongoReviewStore for unit tests. */
export class MemoryReviewStore implements ReviewStore {
  docs = new Map<string, TopicReviewDoc>();
  constructor(private readonly siteId = "nafrok") {}

  async upsertReviews(inputs: ReviewInput[], now: Date): Promise<UpsertCounts> {
    const counts: UpsertCounts = { inserted: 0, changed: 0, unchanged: 0 };
    const latest = new Map(inputs.map((i) => [reviewId(i.topicId, i.reviewer), i]));
    for (const [id, input] of latest) {
      const { doc, change } = mergeReview(this.docs.get(id) ?? null, input, this.siteId, now);
      counts[change]++;
      if (change !== "unchanged") this.docs.set(id, doc);
    }
    return counts;
  }

  async listReviews(filter: { runId?: string } = {}): Promise<TopicReviewDoc[]> {
    return [...this.docs.values()].filter((d) => !filter.runId || d.runId === filter.runId);
  }
}
