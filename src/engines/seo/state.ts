import type { SeoStateDoc } from "@/schemas/seo/store";
import type { ClaimMode } from "./ports";

export const seoStateId = (siteId: string, articleId: string) => `${siteId}:${articleId}`;

/** A run that has not touched its state for this long is treated as dead and may be taken over. */
export const STALE_PREPARING_MS = 15 * 60_000;
/** A run that dies this many times in a row is not tried again by itself (it would re-spend model calls forever). */
export const MAX_CRASHES = 2;

/** The crash counter to store when a claim succeeds: it grows only when a dead run is taken over. */
export function nextCrashes(doc: SeoStateDoc | null, runId: string): number {
  if (!doc || doc.status !== "preparing") return 0;
  return doc.runId === runId ? (doc.crashes ?? 0) : (doc.crashes ?? 0) + 1;
}

/**
 * One rule set for who may start work, shared by the real store and the test store so they cannot drift.
 * - claim: nobody holds it (or the holder is dead, or this run already holds it) and the mode allows it
 * - skip: nothing to do (automatic runs leave a ready, held or failed article alone unless a NEWER revision exists)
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
  return doc.articleRevision >= a.articleRevision ? "skip" : "claim";
}
