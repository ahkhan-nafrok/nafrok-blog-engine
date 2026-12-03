import { z } from "zod";

/**
 * Engine 2: the outline of ONE article. Written by the outline call, validated by code, stored on the article.
 * Sections that share a `unit` number are drafted in ONE model call (about 400 to 500 words per unit), which keeps the
 * number of calls, the repeated prompt prefix and the rate-limit pressure small.
 * The opening section (kind "intro") has no heading: it follows the article title directly.
 * One optional section of kind "faq" may sit just before the closing section: reader questions as H3 with short answers.
 * Checks that need the packet (every mustCover index covered, word ranges) live in the outline validator (M3), not here.
 */
export const SectionKind = z.enum(["intro", "body", "faq", "cta"]);
export type SectionKind = z.infer<typeof SectionKind>;

export const OutlineSection = z.object({
  id: z.string().regex(/^s[0-9]{1,2}$/, "section ids look like s1, s2, ..."),
  /** H2 text. Empty only for the intro. */
  heading: z.string().max(120),
  /** What this section must achieve for the reader, one or two sentences. Used in the draft prompt. */
  purpose: z.string().min(1).max(300),
  /** Zero-based indexes into the packet's `mustCover` list that this section addresses. */
  covers: z.array(z.number().int().min(0).max(20)),
  kind: SectionKind,
  targetWords: z.number().int().min(40).max(900),
  /** Draft unit (1, 2, 3, ...). Same number = same model call. */
  unit: z.number().int().min(1).max(8),
});
export type OutlineSection = z.infer<typeof OutlineSection>;

export const MAX_SECTIONS = 10;
export const MIN_SECTIONS = 3;

export const Outline = z
  .object({
    title: z.string().min(5).max(120),
    /** 2 to 3 sentences, plain text. */
    summary: z.string().min(20).max(500),
    sections: z.array(OutlineSection).min(MIN_SECTIONS).max(MAX_SECTIONS),
  })
  .superRefine((o, ctx) => {
    const issue = (message: string, path: (string | number)[] = ["sections"]) => ctx.addIssue({ code: "custom", message, path });
    const ids = new Set<string>();
    o.sections.forEach((s, i) => {
      if (ids.has(s.id)) issue(`duplicate section id ${s.id}`, ["sections", i, "id"]);
      ids.add(s.id);
      if (s.kind !== "intro" && s.heading.trim() === "") issue("only the intro may have an empty heading", ["sections", i, "heading"]);
      if (s.kind === "intro" && s.heading.trim() !== "") issue("the intro has no heading", ["sections", i, "heading"]);
    });
    const first = o.sections[0];
    const last = o.sections[o.sections.length - 1];
    if (first?.kind !== "intro") issue("the first section must be the intro");
    if (last?.kind !== "cta") issue("the last section must be the call to action");
    if (o.sections.filter((s) => s.kind === "intro").length !== 1) issue("exactly one intro section is required");
    if (o.sections.filter((s) => s.kind === "cta").length !== 1) issue("exactly one call-to-action section is required");
    if (o.sections.filter((s) => s.kind === "faq").length > 1) issue("at most one FAQ section is allowed");
    // Units: start at 1, never go down, never skip a number.
    let prev = 0;
    o.sections.forEach((s, i) => {
      if (s.unit < prev || s.unit > prev + 1 || (i === 0 && s.unit !== 1)) {
        issue(`draft units must run 1, 2, 3 ... in order (section ${s.id} has unit ${s.unit})`, ["sections", i, "unit"]);
      }
      prev = Math.max(prev, s.unit);
    });
    const headings = o.sections.filter((s) => s.heading.trim() !== "").map((s) => s.heading.trim().toLowerCase());
    if (new Set(headings).size !== headings.length) issue("headings must be unique");
  });
export type Outline = z.infer<typeof Outline>;

/** Sections grouped by draft unit, in order. Pure helper used by the pipeline and the tests. */
export function unitsOf(outline: Outline): Array<{ unit: number; sections: OutlineSection[] }> {
  const map = new Map<number, OutlineSection[]>();
  for (const s of outline.sections) map.set(s.unit, [...(map.get(s.unit) ?? []), s]);
  return [...map.entries()].sort((a, b) => a[0] - b[0]).map(([unit, sections]) => ({ unit, sections }));
}

