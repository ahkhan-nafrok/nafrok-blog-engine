/** Equal-jitter exponential backoff: half the delay is fixed, half is random. attempt starts at 1. */
export function backoffDelayMs(
  attempt: number,
  baseDelayMs: number,
  maxDelayMs: number,
  random: () => number = Math.random,
): number {
  const exp = Math.min(maxDelayMs, baseDelayMs * 2 ** Math.max(0, attempt - 1));
  return Math.round(exp / 2 + random() * (exp / 2));
}

/** Retry-After header: seconds ("7") or an HTTP date. Returns milliseconds, or null when absent or unreadable. */
export function parseRetryAfterMs(value: string | null | undefined, now: Date = new Date()): number | null {
  if (!value) return null;
  const v = value.trim();
  if (/^\d+(\.\d+)?$/.test(v)) return Math.round(Number(v) * 1000);
  const at = Date.parse(v);
  if (Number.isNaN(at)) return null;
  return Math.max(0, at - now.getTime());
}

/** Minimum gap between model calls (limits.spacing.minGapSeconds). Returns how long to wait before the next call. */
export function remainingGapMs(lastCallAt: Date | null, now: Date, minGapSeconds: number): number {
  if (!lastCallAt) return 0;
  const elapsed = now.getTime() - lastCallAt.getTime();
  return Math.max(0, Math.ceil(minGapSeconds * 1000 - elapsed));
}
