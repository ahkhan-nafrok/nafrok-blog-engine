import { createHash } from "node:crypto";
import { newId } from "@/lib/ids";
import type { RunStatus } from "@/schemas/research-run";
import type { SerpLimits } from "@/schemas/config";
import type {
  SearchLogDoc,
  SerpCacheDoc,
  SerpOutcome,
  SerpTier,
  SerpTtlKind,
} from "@/schemas/serp-log";
import { SerpProviderError, SerpResponse, type SearchAdapter } from "./types";

/**
 * Every SERP call in the engine goes through this gateway (file 03a).
 * Order per call: cache -> breaker -> caps -> provider -> log -> cache write.
 * Caps and the breaker are computed from `searchLogs`, so they survive Inngest step restarts.
 * Cache hits cost nothing and are not counted.
 */

export type BudgetReason = "run_cap" | "tier_cap" | "weekly_cap" | "monthly_cap" | "breaker";

export class SerpBudgetError extends Error {
  constructor(
    public readonly reason: BudgetReason,
    public readonly detail: string,
  ) {
    super(`SERP budget stop (${reason}): ${detail}`);
    this.name = "SerpBudgetError";
  }
}

/** Which run status a budget stop maps to. null = only that tier is skipped; the run continues. */
export function runStatusForBudgetReason(
  reason: BudgetReason,
): Extract<RunStatus, "partial_serp_failure" | "stopped_serp_cap"> | null {
  switch (reason) {
    case "breaker":
      return "partial_serp_failure";
    case "run_cap":
    case "weekly_cap":
    case "monthly_cap":
      return "stopped_serp_cap";
    case "tier_cap":
      return null;
  }
}

export interface SerpStore {
  getCache(key: string, now: Date): Promise<SerpCacheDoc | null>;
  putCache(doc: SerpCacheDoc): Promise<void>;
  logAttempt(doc: SearchLogDoc): Promise<void>;
  /** Number of counted (live) attempts matching the filter. */
  creditsUsed(filter: { runId?: string; tier?: SerpTier; since?: Date }): Promise<number>;
  /**
   * Final outcome of the most recent live QUERIES of a run, newest first, only attempts at or after `since`.
   * A query that failed and was retried counts once (see queryOutcomes). Cache hits are excluded.
   */
  lastQueryOutcomes(runId: string, limit: number, since?: Date): Promise<SerpOutcome[]>;
}

/**
 * Collapses live attempts (newest first) into one outcome per query.
 * A query ends at attempt 2 (the single retry), or at attempt 1 when that was not a transient failure.
 * An attempt 1 that failed transiently is not final: its retry is the real outcome.
 */
export function queryOutcomes(rows: ReadonlyArray<{ attempt: number; outcome: SerpOutcome }>): SerpOutcome[] {
  return rows
    .filter((r) => r.attempt === 2 || (r.attempt === 1 && r.outcome !== "transient"))
    .map((r) => r.outcome);
}

/** Failures older than this no longer count towards the breaker, so a resumed run can try again after a cool-down. */
export const BREAKER_WINDOW_MS = 10 * 60_000;

export type SerpGatewayConfig = {
  siteId: string;
  country: string;
  language: string;
  limits: SerpLimits;
  /** Per-run cap (limits.runBudget.maxSerpCalls). */
  runCap: number;
  /** From runtime settings. null means "not set" and is treated as ZERO (fail closed). */
  weeklyCap: number | null;
  monthlyCap: number | null;
  /** Defaults to BREAKER_WINDOW_MS. */
  breakerWindowMs?: number | undefined;
};

export type SerpGatewayDeps = {
  adapter: SearchAdapter;
  store: SerpStore;
  config: SerpGatewayConfig;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  makeId?: () => string;
};

export type SerpSearchInput = {
  /** Budget id: a research run id, or "brief-<topicId>" for Phase B. */
  runId: string;
  tier: SerpTier;
  query: string;
  ttlKind: SerpTtlKind;
  /** Set false to force a live call (still writes the cache). Default true. */
  useCache?: boolean;
};

export type SerpSearchResult = { response: SerpResponse; fromCache: boolean };

export type BatchItem = {
  query: string;
  tier: SerpTier;
  ttlKind: SerpTtlKind;
  useCache?: boolean;
};
export type BatchEntry = {
  query: string;
  response: SerpResponse | null;
  fromCache: boolean;
  /** null on success; otherwise a budget reason or "<outcome>: <message>". */
  error: string | null;
};
export type BatchResult = { entries: BatchEntry[]; stoppedBy: BudgetReason | null };

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const FAILURES: ReadonlySet<SerpOutcome> = new Set<SerpOutcome>(["transient", "blocked", "failed"]);

export const normalizeQuery = (q: string): string => q.toLowerCase().replace(/\s+/g, " ").trim();

/** Cache slot. "p1" is the original slot (keys unchanged); Phase B lookups use their own slot so they never share entries with discovery. */
export type CacheVariant = "p1" | "phaseB";

export function cacheKey(
  siteId: string,
  query: string,
  country: string,
  language: string,
  variant: CacheVariant = "p1",
): string {
  return createHash("sha256")
    .update([siteId, normalizeQuery(query), country.toLowerCase(), language.toLowerCase(), variant].join("|"))
    .digest("hex");
}

/** Empty responses are cached briefly so an empty query is not re-billed within the day. */
export const EMPTY_RESPONSE_TTL_MS = DAY_MS;

/** Monday 00:00 UTC of the week containing `d`. */
export function startOfWeekUtc(d: Date): Date {
  const sinceMonday = (d.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - sinceMonday));
}

/** First day of the month 00:00 UTC. */
export function startOfMonthUtc(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
}

export class SerpGateway {
  private readonly now: () => Date;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly makeId: () => string;

  constructor(private readonly deps: SerpGatewayDeps) {
    this.now = deps.now ?? (() => new Date());
    this.sleep = deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.makeId = deps.makeId ?? (() => newId("log"));
  }

  /** Optional follow-up searches yield to evidence, retries and the weekly
   * brief allowance. Normal live attempt checks still run on every request. */
  async expansionCapacity(runId: string, limit: number, evidence: number): Promise<number> {
    const { config, store } = this.deps;
    const now = this.now();
    const [run, used, week, month] = await Promise.all([
      store.creditsUsed({ runId }),
      store.creditsUsed({ runId, tier: "p3_paa" }),
      store.creditsUsed({ since: startOfWeekUtc(now) }),
      store.creditsUsed({ since: startOfMonthUtc(now) }),
    ]);
    const tiers = config.limits.tiers;
    const reserve = evidence + tiers.p6_retry.cap;
    const briefReserve = 45; // shared across the week, including manual brief requests
    const shared = Math.min((config.weeklyCap ?? 0) - week, (config.monthlyCap ?? 0) - month);
    // Allow for a transient retry on every follow-up. Count prior attempts
    // across resumes, even when a failed response was never cached.
    return Math.max(0, Math.min(
      Math.min(limit, tiers.p3_paa.cap) - used,
      Math.floor((Math.min(config.runCap - run, shared - briefReserve) - reserve) / 2),
    ));
  }

  /**
   * One query. Throws SerpBudgetError when a cap or the breaker stops it, SerpProviderError when the
   * provider failed (after one retry for transient failures).
   */
  async search(input: SerpSearchInput): Promise<SerpSearchResult> {
    const { store, adapter, config } = this.deps;
    const query = input.query.replace(/\s+/g, " ").trim();
    if (!query) throw new Error("EMPTY_QUERY");
    const variant: CacheVariant = input.ttlKind === "phaseB" ? "phaseB" : "p1";
    const key = cacheKey(config.siteId, query, config.country, config.language, variant);

    if (input.useCache !== false) {
      const found = await store.getCache(key, this.now());
      // Phase B reuse is limited to the same topic's brief (runId = "brief-<topicId>").
      const hit = found && (variant !== "phaseB" || found.runId === input.runId) ? found : null;
      if (hit) {
        const parsed = SerpResponse.safeParse(hit.parsed);
        if (parsed.success) {
          await this.log({
            runId: input.runId,
            tier: input.tier,
            key,
            query,
            attempt: 0,
            startedAt: this.now(),
            durationMs: 0,
            outcome: "ok",
            cacheHit: true,
          });
          return { response: parsed.data, fromCache: true };
        }
      }
    }

    await this.assertBreaker(input.runId);

    let attempt = 1;
    let tier: SerpTier = input.tier;
    let firstError: SerpProviderError | null = null;

    for (;;) {
      try {
        await this.assertBudget(input.runId, tier);
      } catch (err) {
        // A retry that no longer fits the budget surfaces the original provider error instead.
        if (firstError && err instanceof SerpBudgetError) throw firstError;
        throw err;
      }

      const startedAt = this.now();
      let response: SerpResponse;
      try {
        response = await adapter.search({
          query,
          country: config.country,
          language: config.language,
        });
      } catch (err) {
        const durationMs = this.now().getTime() - startedAt.getTime();
        const providerError = err instanceof SerpProviderError ? err : null;
        await this.log({
          runId: input.runId,
          tier,
          key,
          query,
          attempt,
          startedAt,
          durationMs,
          outcome: providerError ? providerError.outcome : "failed",
          cacheHit: false,
          ...(providerError ? { error: providerError } : {}),
        });
        if (providerError && providerError.outcome === "transient" && attempt === 1) {
          firstError = providerError;
          await this.sleep(config.limits.retryDelayMs);
          attempt = 2;
          tier = "p6_retry";
          continue;
        }
        throw err;
      }

      const durationMs = this.now().getTime() - startedAt.getTime();
      const outcome: SerpOutcome = response.organicResults.length > 0 ? "ok" : "empty";
      await this.log({
        runId: input.runId,
        tier,
        key,
        query,
        attempt,
        startedAt,
        durationMs,
        outcome,
        cacheHit: false,
      });
      {
        // Failed responses are never cached. Empty responses ARE cached, briefly, so they are not re-billed.
        const ttl = outcome === "ok" ? this.ttlMs(input.ttlKind) : EMPTY_RESPONSE_TTL_MS;
        await store.putCache({
          _id: key,
          siteId: config.siteId,
          query,
          country: config.country,
          language: config.language,
          ttlKind: input.ttlKind,
          tier: input.tier,
          runId: input.runId,
          fetchedAt: startedAt,
          expiresAt: new Date(startedAt.getTime() + ttl),
          parsed: response,
        });
      }
      return { response, fromCache: false };
    }
  }

  /** Sequential batch with the configured gap between live calls. Stops on run, weekly, monthly caps or the breaker. */
  async runBatch(runId: string, items: BatchItem[], options: { stopOnFailure?: boolean } = {}): Promise<BatchResult> {
    const entries: BatchEntry[] = [];
    let stoppedBy: BudgetReason | null = null;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item) continue;
      try {
        const r = await this.search({ runId, ...item });
        entries.push({ query: item.query, response: r.response, fromCache: r.fromCache, error: null });
        if (!r.fromCache && i < items.length - 1) await this.sleep(this.deps.config.limits.gapMs);
      } catch (err) {
        if (err instanceof SerpBudgetError) {
          entries.push({ query: item.query, response: null, fromCache: false, error: err.reason });
          if (err.reason !== "tier_cap") {
            stoppedBy = err.reason;
            break;
          }
          continue;
        }
        if (err instanceof SerpProviderError) {
          entries.push({
            query: item.query,
            response: null,
            fromCache: false,
            error: `${err.outcome}: ${err.message}`,
          });
          if (options.stopOnFailure) break;
          continue;
        }
        throw err;
      }
    }
    return { entries, stoppedBy };
  }

  private ttlMs(kind: SerpTtlKind): number {
    const t = this.deps.config.limits.ttlDays;
    switch (kind) {
      case "seed":
        return t.seed * DAY_MS;
      case "paa":
        return t.paa * DAY_MS;
      case "evidence":
        return t.evidence * DAY_MS;
      case "trending":
        return t.trending * DAY_MS;
      case "phaseB":
        return t.phaseBReuseHours * HOUR_MS;
    }
  }

  /** Trips after `failureBreaker` consecutive failed QUERIES (a retried query counts once) inside the time window. */
  private async assertBreaker(runId: string): Promise<void> {
    const n = this.deps.config.limits.failureBreaker;
    const windowMs = this.deps.config.breakerWindowMs ?? BREAKER_WINDOW_MS;
    const since = new Date(this.now().getTime() - windowMs);
    const last = await this.deps.store.lastQueryOutcomes(runId, n, since);
    if (last.length >= n && last.every((o) => FAILURES.has(o))) {
      throw new SerpBudgetError(
        "breaker",
        `${n} consecutive failed queries in the last ${Math.round(windowMs / 60_000)} minutes`,
      );
    }
  }

  private async assertBudget(runId: string, tier: SerpTier): Promise<void> {
    const { store, config } = this.deps;
    const now = this.now();

    const runUsed = await store.creditsUsed({ runId });
    if (runUsed >= config.runCap) {
      throw new SerpBudgetError("run_cap", `${runUsed}/${config.runCap} calls used in this run`);
    }
    const tierCap = config.limits.tiers[tier].cap;
    const tierUsed = await store.creditsUsed({ runId, tier });
    if (tierUsed >= tierCap) {
      throw new SerpBudgetError("tier_cap", `${tier}: ${tierUsed}/${tierCap}`);
    }
    const weeklyCap = config.weeklyCap ?? 0;
    const weekUsed = await store.creditsUsed({ since: startOfWeekUtc(now) });
    if (weekUsed >= weeklyCap) {
      throw new SerpBudgetError("weekly_cap", `${weekUsed}/${weeklyCap} calls this week (UTC)`);
    }
    const monthlyCap = config.monthlyCap ?? 0;
    const monthUsed = await store.creditsUsed({ since: startOfMonthUtc(now) });
    if (monthUsed >= monthlyCap) {
      throw new SerpBudgetError("monthly_cap", `${monthUsed}/${monthlyCap} calls this month (UTC)`);
    }
  }

  private async log(p: {
    runId: string;
    tier: SerpTier;
    key: string;
    query: string;
    attempt: number;
    startedAt: Date;
    durationMs: number;
    outcome: SerpOutcome;
    cacheHit: boolean;
    error?: SerpProviderError;
  }): Promise<void> {
    await this.deps.store.logAttempt({
      _id: this.makeId(),
      siteId: this.deps.config.siteId,
      runId: p.runId,
      tier: p.tier,
      queryHash: p.key,
      query: p.query,
      attempt: p.attempt,
      startedAt: p.startedAt,
      durationMs: Math.max(0, p.durationMs),
      outerStatus: p.error?.outerStatus ?? null,
      innerStatus: p.error?.innerStatus ?? null,
      errorHeader: p.error?.errorHeader ?? null,
      errorCode: p.error?.errorCode ?? null,
      outcome: p.outcome,
      creditsCounted: p.cacheHit ? 0 : 1,
      cacheHit: p.cacheHit,
    });
  }
}
