import { z } from "zod";

/**
 * What the brief model returns (file 03, B10). It never returns URLs, dates, numbers about the market, keywords or
 * headings of its own: it picks IDs from lists the code supplied, and quotes text that is checked against the source.
 * Every property is required and there are no length limits, so the schema stays valid for strict structured output;
 * lengths and counts are enforced by the Quality Gate.
 */
export const BriefOutput = z.object({
  workingTitle: z.string(),
  description: z.string(),
  targetReader: z.string(),
  secondaryKeywordIds: z.array(z.string()),
  mustCover: z.array(z.string()),
  mustAvoid: z.array(z.string()),
  outlineGapIds: z.array(z.string()),
  keyFacts: z.array(z.object({ sourceId: z.string(), quote: z.string() })),
  angle: z.string(),
  ctaServiceId: z.string(),
  ctaText: z.string(),
});
export type BriefOutput = z.infer<typeof BriefOutput>;
