import { z } from "zod";
import { SiteId } from "./common";
import { SerpResponse } from "../tools/serp/types";

/**
 * Budget tiers (file 03a, section 2). "phase_b" is the per-brief allowance (Phase B, one topic at a time).
 * "p6_retry" is the shared retry allowance.
 */
export const SERP_TIERS = [
  "p1_seed",
  "p2_evidence",
  "p3_paa",
  "p4_variants",
  "p5_trending",
  "p6_retry",
  "phase_b",
] as const;
export const SerpTier = z.enum(SERP_TIERS);
export type SerpTier = z.infer<typeof SerpTier>;

/** How long a cached response stays valid. Day counts live in limits.json (serp.ttlDays). */
export const SerpTtlKind = z.enum(["seed", "paa", "evidence", "trending", "phaseB"]);
export type SerpTtlKind = z.infer<typeof SerpTtlKind>;

export const SerpOutcome = z.enum(["ok", "empty", "transient", "blocked", "failed"]);
export type SerpOutcome = z.infer<typeof SerpOutcome>;

/** One cached SERP response (trimmed, parsed fields only). `_id` is the cache key hash. */
export const SerpCacheDoc = z.object({
  _id: z.string().min(1),
  siteId: SiteId,
  query: z.string().min(1),
  country: z.string().length(2),
  language: z.string().min(2),
  ttlKind: SerpTtlKind,
  tier: SerpTier,
  runId: z.string().min(1),
  fetchedAt: z.date(),
  /** TTL index deletes the document after this moment. */
  expiresAt: z.date(),
  parsed: SerpResponse,
});
export type SerpCacheDoc = z.infer<typeof SerpCacheDoc>;

/** One row per attempt (including cache hits). Drives caps, the breaker and reconciliation. */
export const SearchLogDoc = z.object({
  _id: z.string().min(1),
  siteId: SiteId,
  /** The id the budget is tracked against: a research run id, or "brief-<topicId>" for Phase B. */
  runId: z.string().min(1),
  tier: SerpTier,
  queryHash: z.string().min(1),
  query: z.string().min(1),
  /** 0 = cache hit, 1 = first live attempt, 2 = the single retry. */
  attempt: z.number().int().min(0).max(2),
  startedAt: z.date(),
  durationMs: z.number().int().min(0),
  outerStatus: z.number().int().nullable(),
  innerStatus: z.number().int().nullable(),
  errorHeader: z.string().nullable(),
  errorCode: z.string().nullable(),
  outcome: SerpOutcome,
  /** 1 for every live provider attempt (conservative: failed attempts count), 0 for cache hits. */
  creditsCounted: z.union([z.literal(0), z.literal(1)]),
  cacheHit: z.boolean(),
});
export type SearchLogDoc = z.infer<typeof SearchLogDoc>;