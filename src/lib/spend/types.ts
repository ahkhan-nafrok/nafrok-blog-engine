import type { UsageLogDoc } from "@/schemas";

/** Storage the spend meter and the model client need. Implemented by MongoUsageStore (src/lib/db/usage.repo.ts). */
export interface UsageStore {
  insert(doc: UsageLogDoc): Promise<void>;
  /** Sum of estimatedCostUsd for this site since `since`. */
  spentUsdSince(since: Date): Promise<number>;
  /** Model calls (every attempt that reached the provider) and cost for one run. */
  runTotals(runId: string): Promise<{ calls: number; costUsd: number }>;
  /** Calls, tokens and cost of one run, for the run summary. */
  runUsage(runId: string): Promise<{ calls: number; inputTokens: number; outputTokens: number; costUsd: number }>;
  /** Time of the most recent attempt that reached the provider, or null. */
  lastCallAt(): Promise<Date | null>;
}
