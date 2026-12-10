import { z } from "zod";

/** Shapes of config/engine-3/*.json. Imported by direct path, never through the shared schemas barrel. */
const base = { version: z.number().int().positive(), description: z.string().optional() };
const posInt = z.number().int().positive();
const price = z.strictObject({ inputUsdPerMillion: z.number().min(0), outputUsdPerMillion: z.number().min(0) });
const slugId = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "kebab-case id");
const https = z.url({ protocol: /^https$/, hostname: z.regexes.domain });
const range = z
  .strictObject({ minChars: posInt, maxChars: posInt })
  .refine((r) => r.minChars < r.maxChars, "minChars must be below maxChars");

export const SeoLimits = z.strictObject({
  ...base,
  /** Master switch. false stops Engine 3 from starting any run; the pause flag in seoSettings does the same from the screen. */
  enabled: z.boolean(),
  modelCalls: z.strictObject({ e3_seo: z.strictObject({ maxInputTokens: posInt, maxOutputTokens: posInt }) }),
  pricing: z.strictObject({ verified: z.boolean(), source: z.string(), primary: price, escalation: price }),
  attempts: z.strictObject({ primary: posInt, escalation: z.number().int().min(0) }),
  spacing: z.strictObject({ minGapSeconds: z.number().min(0) }),
  retries: z.strictObject({ maxAttempts: posInt, baseDelayMs: posInt, maxDelayMs: posInt }).refine((r) => r.baseDelayMs <= r.maxDelayMs, "baseDelayMs must not exceed maxDelayMs"),
  requestTimeoutMs: posInt,
  step: z.strictObject({ maxSeconds: posInt }),
  runBudget: z.strictObject({ maxModelCalls: posInt, maxCostUsd: z.number().positive() }),
  monthlySubBudgetUsd: z.number().positive(),
});
export type SeoLimits = z.infer<typeof SeoLimits>;

/** Longest one model step can take: the gap, every provider attempt timing out, and the waits between them. */
export function seoStepWorstCaseSeconds(l: SeoLimits): number {
  return l.spacing.minGapSeconds + (l.retries.maxAttempts * l.requestTimeoutMs + (l.retries.maxAttempts - 1) * l.retries.maxDelayMs) / 1000;
}

export const SeoRules = z.strictObject({
  ...base,
  title: range,
  metaDescription: range,
  analysis: z.strictObject({
    introWords: posInt,
    answerFirstSentenceMaxWords: posInt,
    keywordMaxDensity: z.number().positive().max(1),
    keywordMinOccurrencesForStuffing: posInt,
    questionHeadingMatch: z.number().positive().max(1),
    headingMaxChars: posInt,
    faqMinQuestions: posInt,
    minSources: z.number().int().min(0),
    reviewDaysTimeSensitive: posInt,
    reviewDaysEvergreen: posInt,
  }),
  assetTerms: z.array(z.string().regex(/^[a-z]{3,}$/, "one lowercase word")),
  maxRelatedLinks: posInt,
  maxTags: posInt,
});
export type SeoRules = z.infer<typeof SeoRules>;

export const SeoPublish = z.strictObject({
  ...base,
  blogPath: z.string().regex(/^\/[a-z0-9-]+(\/[a-z0-9-]+)*$/, "path like /blog, no trailing slash"),
  language: z.string().min(2),
  robots: z.string().min(1),
  titleSuffix: z.string(),
  author: z.strictObject({ type: z.enum(["Person", "Organization"]), name: z.string().min(1), jobTitle: z.string().optional(), url: https.nullable() }),
  publisher: z.strictObject({ name: z.string().min(1), logoUrl: https.nullable(), sameAs: z.array(https) }),
  faqJsonLd: z.boolean(),
  imageRequired: z.boolean(),
  imageRatios: z.array(z.string()).min(1),
});
export type SeoPublish = z.infer<typeof SeoPublish>;

export const SeoTaxonomy = z
  .strictObject({ ...base, categories: z.array(z.strictObject({ id: slugId, name: z.string().min(1), tags: z.array(slugId).min(1) })).min(1) })
  .superRefine((t, ctx) => {
    const dup = (xs: string[]) => xs.filter((x, i) => xs.indexOf(x) !== i);
    for (const d of dup(t.categories.map((c) => c.id))) ctx.addIssue({ code: "custom", message: `duplicate category id "${d}"` });
    for (const d of dup(t.categories.flatMap((c) => c.tags))) ctx.addIssue({ code: "custom", message: `duplicate tag id "${d}"` });
  });
export type SeoTaxonomy = z.infer<typeof SeoTaxonomy>;

export const LinkStatus = z.enum(["placeholder", "live"]);
export const SeoLinks = z
  .strictObject({
    ...base,
    links: z.array(
      z.strictObject({
        id: slugId,
        title: z.string().min(1),
        path: z.string().regex(/^\/(?!\/)[a-z0-9/-]*$/, "site path starting with a single /"),
        status: LinkStatus,
        terms: z.array(z.string().min(2)).min(1),
      }),
    ),
  })
  .refine((l) => new Set(l.links.map((x) => x.id)).size === l.links.length, "link ids must be unique");
export type SeoLinks = z.infer<typeof SeoLinks>;
