import { z } from "zod";
import { Intent } from "../common";

/**
 * Engine 2's own config schemas (config/engine-2/*.json). Strict: an unknown key is an error, so a typo never
 * silently does nothing. Every file carries a version; each article revision stores the versions it was written with.
 */
const base = { version: z.number().int().positive(), description: z.string().optional() };

const Ceiling = z.strictObject({
  maxInputTokens: z.number().int().positive(),
  maxOutputTokens: z.number().int().positive(),
});
/** `default` means: send no reasoning_effort at all and let the provider choose. */
export const ReasoningLevel = z.enum(["default", "minimal", "low", "medium", "high"]);
export type ReasoningLevel = z.infer<typeof ReasoningLevel>;

const Price = z.strictObject({ inputUsdPerMillion: z.number().min(0), outputUsdPerMillion: z.number().min(0) });

/** limits.json: tokens, money, time and retry ceilings. All provisional until measured on real calls. */
export const WriterLimits = z
  .strictObject({
    ...base,
    /** Reasoning tokens count against the output ceiling, so these are generous on purpose. */
    modelCalls: z.strictObject({ e2_outline: Ceiling, e2_draft: Ceiling }),
    /** How much the model may think per stage. Measured with scripts/outline-try.mts, then tuned here. */
    reasoningEffort: z.strictObject({ e2_outline: ReasoningLevel, e2_draft: ReasoningLevel }),
    pricing: z.strictObject({ verified: z.boolean(), source: z.string().min(1), writer: Price }),
    spacing: z.strictObject({ minGapSeconds: z.number().min(0) }),
    retries: z.strictObject({
      maxAttempts: z.number().int().min(1).max(3),
      baseDelayMs: z.number().int().min(100),
      maxDelayMs: z.number().int().min(100),
    }),
    /** One provider attempt gives up after this long. */
    requestTimeoutMs: z.number().int().min(10_000).max(300_000),
    /** The host's function time limit for ONE workflow step. A step must always fit inside it. */
    step: z.strictObject({ maxSeconds: z.number().int().min(30).max(900) }),
    /** Per article. The model client stops a run that passes either number. */
    runBudget: z.strictObject({ maxModelCalls: z.number().int().positive(), maxCostUsd: z.number().positive() }),
    pack: z.strictObject({ maxTokens: z.number().int().positive() }),
    /** Room kept in every call for rules, the writer brief, the outline and the continuity tail. */
    inputReserveTokens: z.number().int().positive(),
    draft: z.strictObject({
      /** Words per draft call (one unit). */
      unitTargetWords: z.number().int().min(250).max(700),
      /** Last words of the previous unit passed along so transitions read as one voice. */
      continuityTailWords: z.number().int().min(0).max(150),
      /** Extra attempts after output that fails validation (the call is paid for, so keep this at 1). */
      invalidOutputRetries: z.number().int().min(0).max(2),
      /** Extra attempts after a truncated output (asked to be shorter). */
      truncationRetries: z.number().int().min(0).max(2),
    }),
  })
  .superRefine((v, ctx) => {
    const issue = (message: string, path: (string | number)[]) => ctx.addIssue({ code: "custom", message, path });
    for (const k of ["e2_outline", "e2_draft"] as const) {
      const need = v.pack.maxTokens + v.inputReserveTokens;
      if (need > v.modelCalls[k].maxInputTokens) {
        issue(`pack.maxTokens (${v.pack.maxTokens}) + inputReserveTokens (${v.inputReserveTokens}) = ${need} exceeds ${k}.maxInputTokens (${v.modelCalls[k].maxInputTokens})`, ["modelCalls", k, "maxInputTokens"]);
      }
    }
    if (v.retries.baseDelayMs > v.retries.maxDelayMs) issue("baseDelayMs cannot exceed maxDelayMs", ["retries"]);
    const worst = workflowStepWorstCaseSeconds(v);
    if (worst > v.step.maxSeconds * 0.9) {
      issue(`worst case of one model step is about ${Math.ceil(worst)} s, over 90% of step.maxSeconds (${v.step.maxSeconds})`, ["requestTimeoutMs"]);
    }
  });
export type WriterLimits = z.infer<typeof WriterLimits>;

/** Pure: the longest one model step can take: the gap, every attempt timing out, and every wait between attempts. */
export function workflowStepWorstCaseSeconds(v: Pick<WriterLimits, "spacing" | "retries" | "requestTimeoutMs">): number {
  const { maxAttempts, baseDelayMs, maxDelayMs } = v.retries;
  let waits = 0;
  for (let a = 1; a < maxAttempts; a++) waits += Math.min(maxDelayMs, baseDelayMs * 2 ** (a - 1));
  return v.spacing.minGapSeconds + (maxAttempts * v.requestTimeoutMs + waits) / 1000;
}

const WordRange = z.strictObject({
  min: z.number().int().positive(),
  target: z.number().int().positive(),
  max: z.number().int().positive(),
});

/** rules.json: hard rules that code checks (lengths, banned phrases, limits for the post-checks). */
export const WriterRules = z
  .strictObject({
    ...base,
    /** Word range by the packet's search intent. `target` drives the outline; `min` and `max` drive check C2. */
    lengthRanges: z.strictObject({
      informational: WordRange,
      commercial: WordRange,
      transactional: WordRange,
      navigational: WordRange,
    }),
    /** What "short", "standard" and "long" on the Write screen multiply the range by. `auto` equals `standard`. */
    lengthModes: z.strictObject({
      short: z.number().min(0.5).max(1),
      standard: z.literal(1),
      long: z.number().min(1).max(2),
    }),
    outline: z.strictObject({
      minSections: z.number().int().min(3).max(10),
      maxSections: z.number().int().min(3).max(10),
      sectionWordsMin: z.number().int().min(40),
      sectionWordsMax: z.number().int().max(900),
    }),
    /** Draft-stage acceptance of ONE model call, as ratios of the outline's word targets. Outside the band the unit is redone once. */
    draft: z.strictObject({
      sectionMinRatio: z.number().min(0.3).max(1),
      sectionMaxRatio: z.number().min(1).max(2.5),
      unitMinRatio: z.number().min(0.5).max(1),
      unitMaxRatio: z.number().min(1).max(2),
    }),
    checks: z.strictObject({
      /** C4: at most this many [VERIFY] markers. */
      verifyMarkersMax: z.number().int().min(0),
      /** C7: the primary keyword appears in the title or within this many opening words. */
      keywordFirstWords: z.number().int().min(20),
      /** C7: and is not used more than once per this many words. */
      keywordMinGapWords: z.number().int().min(50),
      /** C8: how many times the brand name may appear in the body (D9). */
      brandMentionsMax: z.number().int().min(0),
      /** C5: whole numbers up to this value count as plain counting ("three columns") and need no source. */
      freeIntegerMax: z.number().int().min(0),
    }),
    /** C6: lower-case phrases that fail the article. Specific on purpose: "no guarantee" is fine, "guaranteed results" is not. */
    bannedPhrases: z.array(z.string().min(2)).min(5),
  })
  .superRefine((v, ctx) => {
    const issue = (message: string, path: (string | number)[]) => ctx.addIssue({ code: "custom", message, path });
    for (const intent of Intent.options) {
      const r = v.lengthRanges[intent];
      if (!(r.min <= r.target && r.target <= r.max)) issue(`${intent}: min <= target <= max is required`, ["lengthRanges", intent]);
    }
    if (v.outline.minSections > v.outline.maxSections) issue("minSections cannot exceed maxSections", ["outline"]);
    if (v.outline.sectionWordsMin > v.outline.sectionWordsMax) issue("sectionWordsMin cannot exceed sectionWordsMax", ["outline"]);
    const lowered = v.bannedPhrases.map((p) => p.toLowerCase());
    if (lowered.some((p, i) => p !== v.bannedPhrases[i])) issue("bannedPhrases must be lower case", ["bannedPhrases"]);
    if (new Set(lowered).size !== lowered.length) issue("bannedPhrases has duplicates", ["bannedPhrases"]);
  });
export type WriterRules = z.infer<typeof WriterRules>;

const Line = z.string().min(3).max(400);

/**
 * pack.json: the writing pack, identical for every article. Short rules as arrays, never prose blobs.
 * `status: "placeholder"` until the owner's real theme, samples and brand facts are in; the Write screen shows it.
 */
export const WriterPack = z.strictObject({
  ...base,
  status: z.enum(["placeholder", "real"]),
  theme: z.strictObject({
    voice: z.array(Line).min(1).max(12),
    sentenceStyle: z.array(Line).min(1).max(12),
    readingLevel: z.string().min(3).max(200),
    structure: z.array(Line).min(1).max(12),
    formatting: z.array(Line).min(1).max(12),
    /** How the writer refers to NAFROK. */
    brandReference: z.array(Line).min(1).max(8),
  }),
  /** Phrases the writer must not use (voice, not facts). Matches are reported as notes, not failures. */
  neverSay: z.array(z.string().min(2).max(120)).max(40),
  samples: z
    .array(
      z.strictObject({
        id: z.string().regex(/^[a-z0-9-]{1,40}$/),
        /** Who it was for, what it does, what the owner likes about it. */
        note: z.string().min(3).max(300),
        text: z.string().min(40).max(2500),
      }),
    )
    .max(5),
  brandFacts: z.strictObject({
    /** Statements the writer may make about NAFROK. Nothing else about NAFROK may be claimed. */
    facts: z.array(Line).min(1).max(40),
    forbiddenClaims: z.array(Line).min(1).max(30),
  }),
});
export type WriterPack = z.infer<typeof WriterPack>;
