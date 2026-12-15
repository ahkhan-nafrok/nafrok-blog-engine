import type { SeoStateDoc } from "@/schemas/seo/store";
import type { ClaimMode } from "./ports";

export const seoStateId = (siteId: string, articleId: string) => `${siteId}:${articleId}`;

/** A run that has not touched its state for this long is treated as dead and may be taken over. */
export const STALE_PREPARING_MS = 15 * 60_000;
/** A run that dies this many times in a row is not tried again by itself (it would re-spend model calls forever). */
export const MAX_CRASHES = 2;

/** Failures the outside world usually fixes by itself. Waits before automatic retry 1, 2 and 3; after that it waits for you. */
export const RETRY_DELAYS_MS = [60 * 60_000, 6 * 60 * 60_000, 24 * 60 * 60_000];
const TEMPORARY = new Set(["rate_limited", "provider_error"]);

const monthStartUtc = (d: Date) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);

/**
 * May a FAILED article be tried again without you? The sweeper and the claim rule both ask here, so they cannot disagree.
 * - rate limit or provider error: after a growing wait, at most RETRY_DELAYS_MS.length times in a row
 * - budget or spend cap: once a new month (UTC, like the spend meter) has started
 * - paused while running: as soon as Engine 3 is resumed (nothing runs while it is paused)
 * Everything else (bad data, a crash loop, a newer revision, a failed Regenerate) is left alone.
 */
export function retryDue(doc: SeoStateDoc, now: Date): boolean {
  if (doc.status !== "failed" || !doc.failure || doc.salted) return false;
  const { kind, at } = doc.failure;
  if (kind === "paused") return true;
  if (kind === "budget") return at.getTime() < monthStartUtc(now);
  if (!TEMPORARY.has(kind)) return false;
  const wait = RETRY_DELAYS_MS[doc.retries ?? 0];
  return wait !== undefined && now.getTime() - at.getTime() >= wait;
}

/** The retry counter to store when a claim succeeds. A new revision, a manual run or a success starts again from zero. */
export function nextRetries(doc: SeoStateDoc | null, a: { articleRevision: number; mode: ClaimMode }): number {
  if (!doc || a.mode === "manual" || doc.articleRevision !== a.articleRevision) return 0;
  if (doc.status === "preparing") return doc.retries ?? 0;
  if (doc.status === "failed" && doc.failure && TEMPORARY.has(doc.failure.kind)) return (doc.retries ?? 0) + 1;
  return 0;
}

/** The crash counter to store when a claim succeeds: it grows only when a dead run is taken over. */
export function nextCrashes(doc: SeoStateDoc | null, runId: string): number {
  if (!doc || doc.status !== "preparing") return 0;
  return doc.runId === runId ? (doc.crashes ?? 0) : (doc.crashes ?? 0) + 1;
}

/**
 * One rule set for who may start work, shared by the real store and the test store so they cannot drift.
 * - claim: nobody holds it (or the holder is dead, or this run already holds it) and the mode allows it
 * - skip: nothing to do (automatic runs leave a ready, held or failed article alone unless a NEWER revision exists,
 *   or the failure is one `retryDue` allows)
 * - busy: another live run holds it
 * - dead: the previous run died too many times; the caller records the article as failed (kind "crashed")
 * Manual runs (the "Try again" / "Regenerate" buttons, E3-5) may redo the same revision.
 */
export function claimDecision(doc: SeoStateDoc | null, a: { articleRevision: number; runId: string; mode: ClaimMode; now: Date }): "claim" | "skip" | "busy" | "dead" {
  if (!doc) return "claim";
  if (doc.status === "preparing") {
    if (doc.runId === a.runId) return "claim";
    if (a.now.getTime() - doc.updatedAt.getTime() <= STALE_PREPARING_MS) return "busy";
    // The holder is dead. Take over, unless it already died MAX_CRASHES times: then stop and let a person look.
    return a.mode === "auto" && (doc.crashes ?? 0) >= MAX_CRASHES ? "dead" : "claim";
  }
  if (a.mode === "manual") return "claim";
  if (doc.articleRevision === a.articleRevision && retryDue(doc, a.now)) return "claim";
  return doc.articleRevision >= a.articleRevision ? "skip" : "claim";
}
