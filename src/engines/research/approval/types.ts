import type { StatusChange, TopicStatus } from "@/schemas";

/** What a human can do to a topic in the dashboard (file 03, B12 and M7). */
export type Decision = "approve" | "reject" | "defer" | "reopen";

export const DECISIONS: readonly Decision[] = ["approve", "reject", "defer", "reopen"];

export type RefusalReason = "not_allowed" | "note_required" | "note_too_long";

export type DecisionOutcome =
  | { kind: "applied"; decision: Decision; from: TopicStatus; to: TopicStatus; at: Date }
  /** The rules say no (wrong status, missing note, note too long). Nothing was written. */
  | { kind: "refused"; reason: RefusalReason; status: TopicStatus }
  /** Someone else changed the topic between our read and our write. Nothing was written. */
  | { kind: "stale"; status: TopicStatus | null }
  | { kind: "not_found" };

/**
 * Implemented by `MongoApprovalStore` (lib/db) and the in-memory twin used by tests.
 * `transition` MUST be conditional: it applies only while the topic is still in `from`.
 */
export interface ApprovalStore {
  getStatus(topicId: string): Promise<TopicStatus | null>;
  transition(args: {
    topicId: string;
    packetVersion?: number;
    from: TopicStatus;
    to: TopicStatus;
    change: StatusChange;
    at: Date;
  }): Promise<"applied" | "stale">;
}
