import { z } from "zod";

/**
 * What the model may return in phase E3-4 (design v3, section 8): short text fields and ids only.
 * No URLs, no JSON-LD, no article text. Defined now so that assembly and validation are built against the real shape.
 */
const text = (max: number) => z.string().trim().min(1).max(max);

export const SeoDraft = z.strictObject({
  titleOptions: z.array(text(120)).min(1).max(3),
  metaOptions: z.array(text(300)).min(1).max(2),
  slug: text(80),
  categoryId: text(40),
  tagIds: z.array(text(40)).min(1).max(6),
  imageBrief: text(400),
  suggestedAlt: text(200),
});
export type SeoDraft = z.infer<typeof SeoDraft>;
