import type { UsageStore } from "./types";

/** Policy from file 01, section 3.5: 80% warns and blocks NEW batches; 100% blocks every call. */
export const WARN_FRACTION = 0.8;

export type SpendState = "ok" | "warn" | "blocked";
export type SpendStatus = {
  state: SpendState;
  usedUsd: number;
  /** 0 when no cap is set. */
  capUsd: number;
  /** Percent of the cap used. 100 when no cap is set (fail closed). */
  pct: number;
  reason: string;
};

/**
 * Pure. A null cap means "not set" and is treated as ZERO (fail closed), same as the SERP caps.
 * `reserveUsd` is the worst-case cost of the call about to be made, so one big call cannot jump past the cap.
 */
export function evaluateSpend(usedUsd: number, capUsd: number | null, reserveUsd = 0): SpendStatus {
  if (capUsd === null || capUsd <= 0) {
    return { state: "blocked", usedUsd, capUsd: 0, pct: 100, reason: "monthly spend cap is not set" };
  }
  const pct = (usedUsd / capUsd) * 100;
  if (usedUsd + reserveUsd >= capUsd) {
    return {
      state: "blocked",
      usedUsd,
      capUsd,
      pct,
      reason: `monthly spend cap reached ($${usedUsd.toFixed(4)} used + $${reserveUsd.toFixed(4)} worst case of $${capUsd})`,
    };
  }
  if (usedUsd >= capUsd * WARN_FRACTION) {
    return { state: "warn", usedUsd, capUsd, pct, reason: "80% of the monthly spend cap used" };
  }
  return { state: "ok", usedUsd, capUsd, pct, reason: "within cap" };
}

/** First day of the month 00:00 UTC (same period the SERP caps use). */
export function startOfMonthUtc(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
}

export type SpendMeterDeps = {
  store: UsageStore;
  /** Read the cap from runtime settings on every check, so `settings:set` takes effect at once. */
  getCapUsd: () => Promise<number | null>;
  now?: () => Date;
};

export class SpendMeter {
  private readonly now: () => Date;
  constructor(private readonly deps: SpendMeterDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  /** Status for the dashboard and for the "may we start a new batch?" decision. */
  async status(reserveUsd = 0): Promise<SpendStatus> {
    const [used, cap] = await Promise.all([
      this.deps.store.spentUsdSince(startOfMonthUtc(this.now())),
      this.deps.getCapUsd(),
    ]);
    return evaluateSpend(used, cap, reserveUsd);
  }

  /** New batches (a research run, a labelling batch series) need state "ok". */
  async canStartBatch(): Promise<{ ok: boolean; status: SpendStatus }> {
    const status = await this.status();
    return { ok: status.state === "ok", status };
  }

  /** A single model call is allowed unless the cap (including its worst case) is reached. */
  async checkCall(worstCaseUsd: number): Promise<{ ok: boolean; status: SpendStatus }> {
    const status = await this.status(worstCaseUsd);
    return { ok: status.state !== "blocked", status };
  }
}
