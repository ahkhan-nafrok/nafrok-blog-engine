import { z } from "zod";
import { SiteId } from "./common";

export const RunStatus = z.enum([
  "running",
  "completed",
  "completed_with_errors",
  "stopped_paused",
  "stopped_spend_cap",
  "stopped_serp_cap",
  "partial_serp_failure",
  "rate_limited",
  "failed",
]);
export type RunStatus = z.infer<typeof RunStatus>;

export const ResearchRunDoc = z.object({
  _id: z.string(),
  siteId: SiteId,
  /** Idempotency key. Weekly: "weekly-2026-W45". Manual: "manual-<id>". Unique per site. */
  runKey: z.string().min(1),
  trigger: z.enum(["schedule", "manual"]),
  status: RunStatus,
  startedAt: z.date(),
  endedAt: z.date().optional(),
  /** Optional weekly search suggestions. Arrays keep untrusted terms out of Mongo field names. */
  suggestions: z.object({
    seeds: z.array(z.string()).max(50),
    counts: z.array(z.object({ term: z.string(), count: z.number().int().positive().max(50) })).max(2500),
  }).optional(),
  configVersions: z.record(z.string(), z.number().int()),
  /** e.g. found, deduped, rejected_R2, rejected_X1_EXCLUSION, labelled, label_failed, shortlisted */
  counts: z.record(z.string(), z.number().int().min(0)).default({}),
  serpCallsUsed: z.number().int().min(0).default(0),
  /** Live SERP calls per budget tier, e.g. { p1_seed: 22, p2_evidence: 58 }. */
  serpCallsByTier: z.record(z.string(), z.number().int().min(0)).default({}),
  modelCalls: z.number().int().min(0).default(0),
  inputTokens: z.number().int().min(0).default(0),
  outputTokens: z.number().int().min(0).default(0),
  estimatedCostUsd: z.number().min(0).default(0),
  /** Non-secret error messages only. */
  errors: z.array(z.object({ step: z.string(), message: z.string(), at: z.date() })).default([]),
});
export type ResearchRunDoc = z.infer<typeof ResearchRunDoc>;
