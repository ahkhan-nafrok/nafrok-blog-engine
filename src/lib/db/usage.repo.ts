import type { Collection } from "mongodb";
import type { UsageLogDoc } from "@/schemas";
import type { UsageStore } from "@/lib/spend/types";

/** The only code that writes `usageLogs`. */
export class MongoUsageStore implements UsageStore {
  constructor(
    private readonly col: Collection<UsageLogDoc>,
    private readonly siteId: string,
  ) {}

  async insert(doc: UsageLogDoc): Promise<void> {
    await this.col.insertOne(doc);
  }

  async spentUsdSince(since: Date): Promise<number> {
    const rows = await this.col
      .aggregate<{ total: number }>([
        { $match: { siteId: this.siteId, createdAt: { $gte: since } } },
        { $group: { _id: null, total: { $sum: "$estimatedCostUsd" } } },
      ])
      .toArray();
    return rows[0]?.total ?? 0;
  }

  async runTotals(runId: string): Promise<{ calls: number; costUsd: number }> {
    const rows = await this.col
      .aggregate<{ calls: number; costUsd: number }>([
        { $match: { siteId: this.siteId, runId, status: { $ne: "refused_oversize" } } },
        { $group: { _id: null, calls: { $sum: 1 }, costUsd: { $sum: "$estimatedCostUsd" } } },
      ])
      .toArray();
    return { calls: rows[0]?.calls ?? 0, costUsd: rows[0]?.costUsd ?? 0 };
  }

  async runUsage(runId: string): Promise<{ calls: number; inputTokens: number; outputTokens: number; costUsd: number }> {
    const rows = await this.col
      .aggregate<{ calls: number; inputTokens: number; outputTokens: number; costUsd: number }>([
        { $match: { siteId: this.siteId, runId, status: { $ne: "refused_oversize" } } },
        {
          $group: {
            _id: null,
            calls: { $sum: 1 },
            inputTokens: { $sum: "$inputTokens" },
            outputTokens: { $sum: "$outputTokens" },
            costUsd: { $sum: "$estimatedCostUsd" },
          },
        },
      ])
      .toArray();
    const r = rows[0];
    return { calls: r?.calls ?? 0, inputTokens: r?.inputTokens ?? 0, outputTokens: r?.outputTokens ?? 0, costUsd: r?.costUsd ?? 0 };
  }

  async lastCallAt(): Promise<Date | null> {
    const row = await this.col
      .find({ siteId: this.siteId, status: { $ne: "refused_oversize" } })
      .sort({ createdAt: -1 })
      .limit(1)
      .next();
    return row?.createdAt ?? null;
  }

  /** For the monitoring screen and scripts: totals by stage since a date. */
  async byStageSince(since: Date): Promise<
    Array<{ stage: string; calls: number; inputTokens: number; outputTokens: number; costUsd: number }>
  > {
    const rows = await this.col
      .aggregate<{
        _id: string;
        calls: number;
        inputTokens: number;
        outputTokens: number;
        costUsd: number;
      }>([
        { $match: { siteId: this.siteId, createdAt: { $gte: since }, status: { $ne: "refused_oversize" } } },
        {
          $group: {
            _id: "$stage",
            calls: { $sum: 1 },
            inputTokens: { $sum: "$inputTokens" },
            outputTokens: { $sum: "$outputTokens" },
            costUsd: { $sum: "$estimatedCostUsd" },
          },
        },
        { $sort: { _id: 1 } },
      ])
      .toArray();
    return rows.map((r) => ({ stage: r._id, calls: r.calls, inputTokens: r.inputTokens, outputTokens: r.outputTokens, costUsd: r.costUsd }));
  }
}
