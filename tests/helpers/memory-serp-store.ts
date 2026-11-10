import type { SearchLogDoc, SerpCacheDoc, SerpOutcome, SerpTier } from "@/schemas";
import { queryOutcomes, type SerpStore } from "@/tools/serp/gateway";

/** In-memory SerpStore for unit tests. Mirrors MongoSerpStore semantics. */
export class MemorySerpStore implements SerpStore {
  cache = new Map<string, SerpCacheDoc>();
  logs: SearchLogDoc[] = [];
  async getCache(key: string, now: Date) {
    const d = this.cache.get(key);
    return d && d.expiresAt > now ? d : null;
  }
  async putCache(doc: SerpCacheDoc) {
    this.cache.set(doc._id, doc);
  }
  async logAttempt(doc: SearchLogDoc) {
    this.logs.push(doc);
  }
  async creditsUsed(f: { runId?: string; tier?: SerpTier; since?: Date }) {
    return this.logs.filter(
      (l) =>
        l.creditsCounted === 1 &&
        (f.runId === undefined || l.runId === f.runId) &&
        (f.tier === undefined || l.tier === f.tier) &&
        (f.since === undefined || l.startedAt >= f.since),
    ).length;
  }
  async creditsByTier(runId: string) {
    const out: Record<string, number> = {};
    for (const l of this.logs) if (l.runId === runId && l.creditsCounted === 1) out[l.tier] = (out[l.tier] ?? 0) + 1;
    return out;
  }
  async lastOutcomes(runId: string, limit: number): Promise<SerpOutcome[]> {
    return this.logs
      .filter((l) => l.runId === runId && !l.cacheHit)
      .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())
      .slice(0, limit)
      .map((l) => l.outcome);
  }
  async lastQueryOutcomes(runId: string, limit: number, since?: Date): Promise<SerpOutcome[]> {
    const rows = this.logs
      .filter((l) => l.runId === runId && !l.cacheHit && (since === undefined || l.startedAt >= since))
      .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())
      .slice(0, limit * 3);
    return queryOutcomes(rows).slice(0, limit);
  }
}
