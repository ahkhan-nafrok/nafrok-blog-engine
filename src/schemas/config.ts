import { z } from "zod";
import { Intent, SiteId, TopicType } from "./common";

/** Every config file carries a version. Each research run stores the versions it used. */
const base = {
  version: z.number().int().positive(),
  description: z.string().optional(),
};

export const SiteConfig = z.strictObject({
  ...base,
  siteId: SiteId,
  siteName: z.string().min(1),
  baseUrl: z.url(),
  country: z.string().length(2),
  language: z.string().min(2),
  locale: z.string().min(2),
  audienceSummary: z.string().min(20),
});

export const SeedsConfig = z.strictObject({
  ...base,
  expansion: z.strictObject({
    maxQueries: z.number().int().min(0).max(12),
    markets: z.array(z.array(z.string().min(3).max(150)).min(1).max(52)).max(3),
  }).optional(),
  seeds: z
    .array(
      z.strictObject({
        phrase: z.string().min(3),
        type: TopicType,
        priority: z.number().int().min(1).max(5).default(3),
        note: z.string().optional(),
      }),
    )
    .min(1)
    .max(50),
});

export const ExclusionsConfig = z.strictObject({
  ...base,
  blockedTerms: z.array(z.string().min(1)),
  blockedTopics: z.array(z.string().min(3)),
});

export const ServicesMapConfig = z.strictObject({
  ...base,
  services: z
    .array(
      z.strictObject({
        id: z.string().regex(/^[a-z0-9-]+$/),
        name: z.string().min(1),
        pagePath: z.string().startsWith("/").optional(),
        allowTerms: z.array(z.string().min(1)).min(1),
      }),
    )
    .min(1),
  denyTerms: z.array(z.string().min(1)),
});

export const ThresholdsConfig = z
  .strictObject({
    ...base,
    registry: z.strictObject({
      nearDuplicateMin: z.number().gt(0).lte(1),
      cannibalizationMin: z.number().gt(0).lt(1),
      rejectedCooldownDays: z.number().int().min(0),
      deferredResurfaceDays: z.number().int().min(0),
      stopwords: z.array(z.string().min(1)),
    }),
    scoring: z.strictObject({
      /** Bounded inside evidenceStrength. Zero restores the original evidence calculation. */
      suggestionPoints: z.number().min(0).max(6).default(0),
      weights: z.strictObject({
        relevance: z.number().min(0),
        intentFit: z.number().min(0),
        evidenceStrength: z.number().min(0),
        competitionProxy: z.number().min(0),
        businessValue: z.number().min(0),
      }),
      /** Intent -> preference 0..1 (how much we want readers with this intent). */
      intentPreference: z.record(Intent, z.number().min(0).max(1)),
      /** Independent source kinds needed for full evidence score. */
      evidenceSourceCap: z.number().int().min(1),
      /** Relevance factor multiplier when no allow-term matched. */
      noAllowTermMultiplier: z.number().min(0).max(1),
      /** Number of SERP results inspected for the competition proxy. */
      competitionTopResults: z.number().int().min(1).max(20),
    }),
    pipeline: z.strictObject({
      labelBatchSize: z.number().int().min(1).max(20),
      evidenceTopN: z.number().int().min(1),
      shortlistSize: z.number().int().min(1),
      freshnessWindowDays: z.number().int().min(1),
    }),
    qualityGate: z.strictObject({
      descriptionMinWords: z.number().int().min(1),
      descriptionMaxWords: z.number().int().min(1),
      descriptionMinSentences: z.number().int().min(1),
      descriptionMaxSentences: z.number().int().min(1),
      mustCoverMin: z.number().int().min(1),
      mustCoverMax: z.number().int().min(1),
      mustAvoidMin: z.number().int().min(0),
      secondaryKeywordsMax: z.number().int().min(0).max(8),
      minIndependentSourceKinds: z.number().int().min(1),
    }),
  })
  .superRefine((v, ctx) => {
    const w = v.scoring.weights;
    const sum =
      w.relevance + w.intentFit + w.evidenceStrength + w.competitionProxy + w.businessValue;
    if (sum !== 100) {
      ctx.addIssue({
        code: "custom",
        message: `scoring weights must sum to 100, got ${sum}`,
        path: ["scoring", "weights"],
      });
    }
    if (v.registry.cannibalizationMin >= v.registry.nearDuplicateMin) {
      ctx.addIssue({
        code: "custom",
        message: "cannibalizationMin must be below nearDuplicateMin",
        path: ["registry"],
      });
    }
    if (v.pipeline.shortlistSize > v.pipeline.evidenceTopN) {
      ctx.addIssue({
        code: "custom",
        message: "shortlistSize cannot exceed evidenceTopN",
        path: ["pipeline"],
      });
    }
    const q = v.qualityGate;
    if (
      q.descriptionMinWords >= q.descriptionMaxWords ||
      q.mustCoverMin > q.mustCoverMax ||
      q.descriptionMinSentences > q.descriptionMaxSentences
    ) {
      ctx.addIssue({
        code: "custom",
        message: "quality gate min/max ranges are inverted",
        path: ["qualityGate"],
      });
    }
  });

const CallCeiling = z.strictObject({
  maxInputTokens: z.number().int().positive(),
  maxOutputTokens: z.number().int().positive(),
});

const SerpTierLimit = z
  .strictObject({
    /** What a normal run plans to spend in this tier. */
    planned: z.number().int().min(0),
    /** Hard ceiling for this tier within one run (phase_b: within one brief). */
    cap: z.number().int().positive(),
  })
  .refine((t) => t.planned <= t.cap, { message: "planned cannot exceed cap" });

export const SerpLimits = z.strictObject({
  /** Consecutive failed attempts that stop a run (status partial_serp_failure). */
  failureBreaker: z.number().int().min(1).max(10),
  /** Queries per Inngest step. */
  batchSize: z.number().int().min(1).max(20),
  /** Pause between live calls inside a batch. */
  gapMs: z.number().int().min(0),
  /** Wait before the single retry of a transient failure. */
  retryDelayMs: z.number().int().min(0),
  /** Cap for manual experiments in scripts (serp-probe and similar). */
  testCallCap: z.number().int().positive(),
  tiers: z.strictObject({
    p1_seed: SerpTierLimit,
    p2_evidence: SerpTierLimit,
    p3_paa: SerpTierLimit,
    p4_variants: SerpTierLimit,
    p5_trending: SerpTierLimit,
    p6_retry: SerpTierLimit,
    phase_b: SerpTierLimit,
  }),
  ttlDays: z.strictObject({
    seed: z.number().positive(),
    paa: z.number().positive(),
    evidence: z.number().positive(),
    trending: z.number().positive(),
    phaseBReuseHours: z.number().positive(),
  }),
});
export type SerpLimits = z.infer<typeof SerpLimits>;

const ModelPrice = z.strictObject({
  inputUsdPerMillion: z.number().min(0),
  outputUsdPerMillion: z.number().min(0),
});

/** Prices per model ROLE (light/writer), because deployment names live only in env. */
export const PricingConfig = z.strictObject({
  /** false until you confirm the numbers on Azure's own pricing page. Cost figures stay "estimated" until then. */
  verified: z.boolean(),
  source: z.string().min(1),
  light: ModelPrice,
  writer: ModelPrice,
});
export type PricingConfig = z.infer<typeof PricingConfig>;

export const LimitsConfig = z.strictObject({
  ...base,
  modelCalls: z.strictObject({ e1_label: CallCeiling, e1_brief: CallCeiling }),
  pricing: PricingConfig,
  spacing: z.strictObject({ minGapSeconds: z.number().min(0) }),
  retries: z.strictObject({
    maxAttempts: z.number().int().min(1).max(5),
    baseDelayMs: z.number().int().min(100),
    maxDelayMs: z.number().int().min(100),
  }),
  runBudget: z.strictObject({
    maxModelCalls: z.number().int().positive(),
    maxCostUsd: z.number().positive(),
    maxSerpCalls: z.number().int().positive(),
  }),
  serp: SerpLimits,
  webFetch: z.strictObject({
    maxRequestsPerSecondPerDomain: z.number().positive(),
    timeoutMs: z.number().int().positive(),
    maxPageBytes: z.number().int().positive(),
    userAgent: z.string().min(10),
  }),
});

export const FeedsConfig = z.strictObject({
  ...base,
  sources: z.array(
    z.strictObject({
      id: z.string().regex(/^[a-z0-9-]+$/),
      name: z.string().min(1),
      url: z.url(),
      type: z.enum(["trending", "regulatory"]),
      /** True when the feed is an official/primary source (needed for regulatory topics). */
      primary: z.boolean(),
    }),
  ),
});

export const CompetitorsConfig = z.strictObject({
  ...base,
  competitors: z.array(
    z.strictObject({
      name: z.string().min(1),
      sitemapUrls: z.array(z.url()).min(1),
    }),
  ),
});

export const HeavyDomainsConfig = z.strictObject({
  ...base,
  domains: z.array(z.string().regex(/^[a-z0-9.-]+\.[a-z]{2,}$/)),
});

export const Engine1ConfigSchemas = {
  site: SiteConfig,
  seeds: SeedsConfig,
  exclusions: ExclusionsConfig,
  servicesMap: ServicesMapConfig,
  thresholds: ThresholdsConfig,
  limits: LimitsConfig,
  feeds: FeedsConfig,
  competitors: CompetitorsConfig,
  heavyDomains: HeavyDomainsConfig,
} as const;

export type Engine1Config = {
  [K in keyof typeof Engine1ConfigSchemas]: z.infer<(typeof Engine1ConfigSchemas)[K]>;
};

