import type { Collection, Filter } from "mongodb";
import type { SearchLogDoc, SerpCacheDoc, SerpOutcome, SerpTier } from "@/schemas";
import type { SerpStore } from "@/tools/serp/gateway";
import { startOfMonthUtc, startOfWeekUtc } from "@/tools/serp/gateway";

export type SerpCollections = {
  serpCache: Collection<SerpCacheDoc>;
  searchLogs: Collection<SearchLogDoc>;
};

/** The only code that writes `serpCache` and `searchLogs`. */
export class MongoSerpStore implements SerpStore {
  constructor(
    private readonly cols: SerpCollections,
    private readonly siteId: string,
  ) {}

  async getCache(key: string, now: Date): Promise<SerpCacheDoc | null> {
    // The TTL index deletes lazily (about once a minute), so expiry is also checked here.
    return this.cols.serpCache.findOne({ _id: key, siteId: this.siteId, expiresAt: { $gt: now } });
  }

  async putCache(doc: SerpCacheDoc): Promise<void> {
    const { _id, ...fields } = doc;
    await this.cols.serpCache.updateOne({ _id }, { $set: fields }, { upsert: true });
  }

  async logAttempt(doc: SearchLogDoc): Promise<void> {
    await this.cols.searchLogs.insertOne(doc);
  }

  async creditsUsed(filter: { runId?: string; tier?: SerpTier; since?: Date }): Promise<number> {
    const f: Filter<SearchLogDoc> = { siteId: this.siteId, creditsCounted: 1 };
    if (filter.runId !== undefined) f.runId = filter.runId;
    if (filter.tier !== undefined) f.tier = filter.tier;
    if (filter.since !== undefined) f.startedAt = { $gte: filter.since };
    return this.cols.searchLogs.countDocuments(f);
  }

  async lastOutcomes(runId: string, limit: number): Promise<SerpOutcome[]> {
    const rows = await this.cols.searchLogs
      .find({ siteId: this.siteId, runId, cacheHit: false })
      .sort({ startedAt: -1 })
      .limit(limit)
      .toArray();
    return rows.map((r) => r.outcome);
  }

  /** Live calls per tier for one run (written to researchRuns.serpCallsByTier). */
  async creditsByTier(runId: string): Promise<Record<string, number>> {
    const rows = await this.cols.searchLogs
      .aggregate<{ _id: string; n: number }>([
        { $match: { siteId: this.siteId, runId, creditsCounted: 1 } },
        { $group: { _id: "$tier", n: { $sum: 1 } } },
      ])
      .toArray();
    return Object.fromEntries(rows.map((r) => [r._id, r.n]));
  }

  /** For the reconcile script: compare these numbers with the Bright Data dashboard. */
  async report(now: Date = new Date()) {
    const startOfDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const monthStart = startOfMonthUtc(now);
    const [today, week, month, monthAttempts, monthCacheHits, recentFailures] = await Promise.all([
      this.creditsUsed({ since: startOfDay }),
      this.creditsUsed({ since: startOfWeekUtc(now) }),
      this.creditsUsed({ since: monthStart }),
      this.cols.searchLogs.countDocuments({ siteId: this.siteId, startedAt: { $gte: monthStart } }),
      this.cols.searchLogs.countDocuments({
        siteId: this.siteId,
        startedAt: { $gte: monthStart },
        cacheHit: true,
      }),
      this.cols.searchLogs
        .find({ siteId: this.siteId, outcome: { $in: ["transient", "blocked", "failed"] } })
        .sort({ startedAt: -1 })
        .limit(10)
        .toArray(),
    ]);
    return { today, week, month, monthAttempts, monthCacheHits, recentFailures };
  }
}