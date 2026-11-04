import { z } from "zod";
import { SiteId } from "./common";

/** Output contract of the Topic Registry (rule R8). No article text, no model involved. */
export const RegistryVerdict = z.enum([
  "OK",
  "DUPLICATE",
  "NEAR_DUPLICATE",
  "CANNIBALIZATION_RISK",
  "COOLDOWN",
  "RESURFACE",
]);
export type RegistryVerdict = z.infer<typeof RegistryVerdict>;

/** R2..R7 are registry rules (file 01, 6.5). X1..X4 are the rule filters of step A5. */
export const ScreeningRuleId = z.enum([
  "NONE",
  "R2",
  "R3",
  "R4",
  "R5",
  "R6",
  "R7",
  "X1_EXCLUSION",
  "X2_DENY_TERM",
  "X3_LANGUAGE",
  "X4_GEOGRAPHY",
]);
export type ScreeningRuleId = z.infer<typeof ScreeningRuleId>;

export const RegistryResult = z.object({
  verdict: RegistryVerdict,
  ruleId: ScreeningRuleId,
  matchedTopicIds: z.array(z.string()),
  similarity: z.number().min(0).max(1).nullable(),
});
export type RegistryResult = z.infer<typeof RegistryResult>;

/**
 * Rule R10: every screened candidate is recorded so it is not re-screened.
 * Kept out of `topics` so the unique normKey index on `topics` stays meaningful.
 */
export const ScreeningDoc = z.object({
  _id: z.string(),
  siteId: SiteId,
  runId: z.string(),
  rawKeyword: z.string().min(1),
  normKey: z.string().min(1),
  verdict: RegistryVerdict,
  ruleId: ScreeningRuleId,
  matchedTopicIds: z.array(z.string()),
  similarity: z.number().min(0).max(1).nullable(),
  passed: z.boolean(),
  createdAt: z.date(),
});
export type ScreeningDoc = z.infer<typeof ScreeningDoc>;
