import type { Outline, OutlineSection } from "@/schemas/writer/outline";
import type { WriterLimits, WriterRules } from "@/schemas/writer/config";
import { Outline as OutlineSchema } from "@/schemas/writer/outline";
import type { WordRange } from "../length";
import { mustCoverIndex } from "../brief";
import { findInjection } from "@/tools/text/untrusted";
import type { OutlineOutput } from "./schema";

export type OutlineContext = {
  mustCoverCount: number;
  range: WordRange;
  rules: WriterRules["outline"];
  unitTargetWords: number;
};

/** Plain headings that say nothing. Rejected so the reader gets a heading that works. */
const GENERIC = /^(introduction|intro|overview|conclusion|in conclusion|summary|final thoughts?|closing thoughts?|wrapping up|the end)$/i;

/** Mid-way sizes: a unit may hold up to GROW x the target while grouping, and may not pass LIMIT x after rescaling. */
const GROW = 1.25;
const LIMIT = 1.5;
const TINY_LAST = 0.4;

/**
 * Turns the model's outline into the stored one, deterministically. The model proposes; code decides:
 * kinds are forced (first = intro, last = cta, rest = body), cover ids become zero-based indexes (unknown ids
 * dropped), target words are rescaled to the intent's word target, ids and draft units are assigned here.
 * Never throws: whatever is still wrong is reported by `outlineProblems`.
 */
export function assembleOutline(raw: OutlineOutput, ctx: OutlineContext): { outline: Outline; notes: string[] } {
  const notes: string[] = [];
  // One FAQ section is kept (the last one the model proposed) and sits directly before the closing section. Any other
  // "faq" becomes "body". With fewer than four sections there is no room for a FAQ, so it becomes "body" too.
  const proposed = raw.sections;
  const n = proposed.length;
  const middleFaqs = proposed.map((s, i) => (s.kind === "faq" && i > 0 && i < n - 1 ? i : -1)).filter((i) => i >= 0);
  const faqAt = n >= 4 && middleFaqs.length > 0 ? (middleFaqs[middleFaqs.length - 1] ?? -1) : -1;
  let src = proposed;
  if (faqAt >= 0 && faqAt !== n - 2) {
    const moved = proposed[faqAt];
    src = proposed.filter((_, i) => i !== faqAt);
    if (moved) src.splice(n - 2, 0, moved);
    notes.push("the FAQ section moved to just before the closing section");
  }

  const covers = src.map((s) => {
    const idx = new Set<number>();
    for (const id of s.covers) {
      const i = mustCoverIndex(id);
      if (i === null || i < 0 || i >= ctx.mustCoverCount) notes.push(`unknown cover id "${id}" dropped`);
      else idx.add(i);
    }
    return [...idx].sort((a, b) => a - b);
  });

  const weights = src.map((s) => (Number.isFinite(s.targetWords) && s.targetWords > 0 ? s.targetWords : ctx.range.target / Math.max(1, n)));
  const words = rescale(weights, ctx.range.target, ctx.rules.sectionWordsMin, ctx.rules.sectionWordsMax);
  if (n && Math.abs(weights.reduce((a, b) => a + b, 0) - ctx.range.target) > ctx.range.target * 0.1) notes.push("section word targets rescaled to the length target");

  const kinds = src.map((s, i) => (i === 0 ? "intro" : i === n - 1 ? "cta" : faqAt >= 0 && i === n - 2 ? "faq" : "body") as OutlineSection["kind"]);
  src.forEach((s, i) => { if (s.kind !== kinds[i]) notes.push(`section ${i + 1} kind "${s.kind}" set to "${kinds[i]}"`); });

  const units = assignUnits(words, ctx.unitTargetWords);
  const sections: OutlineSection[] = src.map((s, i) => ({
    id: `s${i + 1}`,
    heading: kinds[i] === "intro" ? "" : fitText(s.heading, 120),
    purpose: fitText(s.purpose, 300),
    covers: covers[i] ?? [],
    kind: kinds[i] ?? "body",
    targetWords: words[i] ?? 0,
    unit: units[i] ?? 1,
  }));
  return { outline: { title: fitText(raw.title, 120), summary: fitText(raw.summary, 500), sections }, notes };
}

/** Cuts text to `max` characters at the last sentence end (or word end) that fits. Pure; text already short enough is returned unchanged. */
export function fitText(text: string, max: number): string {
  const t = text.trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const sentence = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
  if (sentence > max * 0.4) return cut.slice(0, sentence + 1).trim();
  const word = cut.lastIndexOf(" ");
  return `${(word > 0 ? cut.slice(0, word) : cut).replace(/[,;:\s]+$/, "")}.`;
}

/** Scales weights so they sum to `total`, keeps each within [min, max], then spreads any rounding drift. Pure. */
export function rescale(weights: number[], total: number, min: number, max: number): number[] {
  const sum = weights.reduce((a, b) => a + b, 0) || 1;
  const out = weights.map((w) => Math.min(max, Math.max(min, Math.round((w * total) / sum))));
  let drift = total - out.reduce((a, b) => a + b, 0);
  // Spread the drift over sections that still have room, largest room first. Bounded loop.
  for (let guard = 0; guard < 200 && drift !== 0; guard++) {
    const dir = drift > 0 ? 1 : -1;
    let best = -1;
    let room = 0;
    out.forEach((v, i) => {
      const r = dir > 0 ? max - v : v - min;
      if (r > room) { room = r; best = i; }
    });
    if (best < 0) break;
    const step = Math.min(Math.abs(drift), room, 25);
    out[best] = (out[best] ?? 0) + dir * step;
    drift -= dir * step;
  }
  return out;
}

/** Groups consecutive sections into draft units of about `unitWords` each. Returns the unit number (1-based) per section. */
export function assignUnits(words: number[], unitWords: number): number[] {
  const cap = unitWords * GROW;
  const unitOf: number[] = [];
  const sizes: number[] = [];
  words.forEach((w, i) => {
    const last = sizes.length - 1;
    if (last >= 0 && (sizes[last] ?? 0) + w <= cap) {
      sizes[last] = (sizes[last] ?? 0) + w;
    } else {
      sizes.push(w);
    }
    unitOf[i] = sizes.length;
  });
  // A very small last unit costs a whole call: merge it back when the result stays reasonable.
  const k = sizes.length;
  if (k > 1 && (sizes[k - 1] ?? 0) < unitWords * TINY_LAST && (sizes[k - 2] ?? 0) + (sizes[k - 1] ?? 0) <= unitWords * LIMIT) {
    return unitOf.map((u) => (u === k ? k - 1 : u));
  }
  return unitOf;
}

/**
 * Everything the code requires of an outline, as readable problems for the retry. Empty list = usable.
 * The first problem list is also what the model sees on its one retry, so each line says what to change.
 */
export function outlineProblems(o: Outline, ctx: OutlineContext, limits: Pick<WriterLimits, "draft">, range: WordRange = ctx.range): string[] {
  const out: string[] = [];
  const parsed = OutlineSchema.safeParse(o);
  if (!parsed.success) for (const i of parsed.error.issues.slice(0, 6)) out.push(`${i.path.join(".") || "outline"}: ${i.message}`);

  for (const s of o.sections) {
    if (findInjection(`${s.heading} ${s.purpose}`)) out.push(`section ${s.id} contains text that reads like an instruction to a model; rewrite it plainly`);
  }
  const n = o.sections.length;
  if (n < ctx.rules.minSections || n > ctx.rules.maxSections) out.push(`use ${ctx.rules.minSections} to ${ctx.rules.maxSections} sections (you gave ${n})`);

  const covered = new Set(o.sections.flatMap((s) => s.covers));
  const missing: string[] = [];
  for (let i = 0; i < ctx.mustCoverCount; i++) if (!covered.has(i)) missing.push(`m${i + 1}`);
  if (missing.length) out.push(`these mustCover ids are not covered by any section: ${missing.join(", ")}`);

  for (const s of o.sections) {
    if (s.kind !== "intro" && GENERIC.test(s.heading.trim())) out.push(`section "${s.heading}" has a generic heading; say what the section does for the reader`);
    if (s.targetWords < ctx.rules.sectionWordsMin || s.targetWords > ctx.rules.sectionWordsMax) {
      out.push(`section ${s.id} is ${s.targetWords} words; keep sections between ${ctx.rules.sectionWordsMin} and ${ctx.rules.sectionWordsMax}`);
    }
  }

  const total = o.sections.reduce((a, s) => a + s.targetWords, 0);
  if (total < range.min || total > range.max) out.push(`section targets add up to ${total} words; the article must be ${range.min} to ${range.max}`);

  const perUnit = new Map<number, number>();
  for (const s of o.sections) perUnit.set(s.unit, (perUnit.get(s.unit) ?? 0) + s.targetWords);
  const maxUnit = limits.draft.unitTargetWords * LIMIT;
  for (const [u, w] of perUnit) if (w > maxUnit) out.push(`unit ${u} holds ${w} words, too much for one writing call (about ${Math.round(maxUnit)} at most); split a large section`);
  if (perUnit.size < 2 || perUnit.size > 6) out.push(`the article needs 2 to 6 writing units (it has ${perUnit.size})`);
  return out;
}

