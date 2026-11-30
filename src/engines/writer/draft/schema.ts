import { z } from "zod";

/**
 * What the draft model returns for ONE unit (a few consecutive sections). All properties required and no length limits,
 * so the schema stays valid for strict structured output; code checks everything else (validate.ts).
 * The model writes section BODIES only: code adds each heading, so headings always match the outline.
 */
export const DraftOutput = z.object({
  sections: z.array(z.object({ id: z.string(), markdown: z.string() })),
  /** One line of what this unit established, for the units after it. */
  summary: z.string(),
  /** Short descriptions of claims a human should check. Each one has a [VERIFY] marker in the text. */
  claimsToVerify: z.array(z.string()),
  /** Key-fact ids from the brief ("f1", "f2") that the text relies on. */
  factsUsed: z.array(z.string()),
});
export type DraftOutput = z.infer<typeof DraftOutput>;
