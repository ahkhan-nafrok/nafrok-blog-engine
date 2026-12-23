import type { PubStateDoc } from "@/schemas/publish/store";

/** What a publish run may do with an article's state. Pure, so the memory fake and the Mongo store decide identically. */
export type ClaimDecision = "claim" | "takeover" | "busy" | "skip" | "dead";

export function claimDecision(doc: PubStateDoc | null, a: { runId: string; mode: "now" | "scheduled"; now: Date; leaseMs: number; maxCrashes: number }): ClaimDecision {
  if (!doc || !doc.approval) return "skip";
  if (doc.status === "publishing") {
    if (doc.runId === a.runId) return "claim"; // the same run asking again (a retried step)
    if (a.now.getTime() - doc.updatedAt.getTime() < a.leaseMs) return "busy";
    return (doc.crashes ?? 0) >= a.maxCrashes ? "dead" : "takeover";
  }
  if (doc.status === "approved") return a.mode === "now" ? "claim" : "skip";
  if (doc.status === "scheduled") {
    if (a.mode === "now") return "claim";
    return doc.publishAt && doc.publishAt.getTime() <= a.now.getTime() ? "claim" : "busy";
  }
  return "skip";
}

export function nextCrashes(doc: PubStateDoc, decision: ClaimDecision, runId: string): number {
  if (decision === "takeover") return (doc.crashes ?? 0) + 1;
  if (doc.status === "publishing" && doc.runId === runId) return doc.crashes ?? 0;
  return 0;
}

/** Plain-words status for the screens. */
export function describeStatus(doc: PubStateDoc | null, drafted: boolean): string {
  if (!drafted) return "Not drafted";
  if (!doc) return "Not started";
  if (doc.status === "publishing") return "Publishing now";
  if (doc.status === "scheduled") return "Scheduled";
  if (doc.status === "approved") return "Approved";
  if (doc.status === "held") return "Held";
  if (doc.live?.state === "live") return "Live";
  if (doc.live?.state === "unpublished") return "Unpublished";
  return doc.imageId ? "Ready to review" : "Needs an image";
}
