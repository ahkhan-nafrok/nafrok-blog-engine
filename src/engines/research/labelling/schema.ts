import { z } from "zod";

/**
 * Output contract of the labelling call (file 03, B8). Every property is required and no string or array has
 * length limits, so the schema stays valid for strict structured output; lengths are trimmed in code.
 */
export const LabelItem = z.object({
  id: z.string(),
  intent: z.enum(["informational", "commercial", "transactional", "navigational"]),
  funnelStage: z.enum(["awareness", "consideration", "decision"]),
  angle: z.string(),
  relevance: z.number().int().min(1).max(5),
  relevanceReason: z.string(),
  flags: z.array(z.string()),
});
export const LabelBatch = z.object({ items: z.array(LabelItem) });
export type LabelItem = z.infer<typeof LabelItem>;
export type LabelBatch = z.infer<typeof LabelBatch>;
