import type { UsageLogDoc } from "@/schemas";
import type { UsageStore } from "@/lib/spend/types";

export class MemoryUsageStore implements UsageStore {
  rows: UsageLogDoc[] = [];
  failInsert = false;
  async insert(doc: UsageLogDoc) {
    if (this.failInsert) throw new Error("db down");
    this.rows.push(doc);
  }
  async spentUsdSince(since: Date) {
    return this.rows.filter((r) => r.createdAt >= since).reduce((s, r) => s + r.estimatedCostUsd, 0);
  }
  async runTotals(runId: string) {
    const rows = this.rows.filter((r) => r.runId === runId && r.status !== "refused_oversize");
    return { calls: rows.length, costUsd: rows.reduce((s, r) => s + r.estimatedCostUsd, 0) };
  }
  async runUsage(runId: string) {
    const rows = this.rows.filter((r) => r.runId === runId && r.status !== "refused_oversize");
    return {
      calls: rows.length,
      inputTokens: rows.reduce((s, r) => s + r.inputTokens, 0),
      outputTokens: rows.reduce((s, r) => s + r.outputTokens, 0),
      costUsd: rows.reduce((s, r) => s + r.estimatedCostUsd, 0),
    };
  }
  async lastCallAt() {
    const rows = this.rows.filter((r) => r.status !== "refused_oversize");
    return rows.length ? new Date(Math.max(...rows.map((r) => r.createdAt.getTime()))) : null;
  }
}
