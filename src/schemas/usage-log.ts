import { z } from "zod";
import { SiteId } from "./common";

export const UsageStage = z.enum([
  "e1_label",
  "e1_brief",
  "e2_outline",
  "e2_draft",
  "e3_seo",
  "e4_audit_check",
]);
export type UsageStage = z.infer<typeof UsageStage>;

export const UsageStatus = z.enum([
  "ok",
  "error",
  "rate_limited",
  "refused_oversize",
  "schema_invalid",
]);

export const UsageLogDoc = z.object({
  _id: z.string(),
  siteId: SiteId,
  stage: UsageStage,
  model: z.string().min(1),
  inputTokens: z.number().int().min(0),
  outputTokens: z.number().int().min(0),
  estimatedCostUsd: z.number().min(0),
  durationMs: z.number().int().min(0),
  status: UsageStatus,
  runId: z.string().optional(),
  topicId: z.string().optional(),
  createdAt: z.date(),
});
export type UsageLogDoc = z.infer<typeof UsageLogDoc>;
