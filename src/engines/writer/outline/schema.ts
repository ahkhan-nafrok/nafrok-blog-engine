import { z } from "zod";

/**
 * What the outline model returns. Every property is required and there are no length limits, so the schema stays valid
 * for strict structured output; counts, ranges and coverage are enforced by code (assemble.ts). The model does NOT
 * choose section ids or draft units: code assigns both.
 */
export const OutlineOutput = z.object({
  title: z.string(),
  summary: z.string(),
  sections: z.array(
    z.object({
      heading: z.string(),
      purpose: z.string(),
      /** mustCover ids from the brief: "m1", "m2", ... */
      covers: z.array(z.string()),
      kind: z.enum(["intro", "body", "faq", "cta"]),
      targetWords: z.number(),
    }),
  ),
});
export type OutlineOutput = z.infer<typeof OutlineOutput>;

