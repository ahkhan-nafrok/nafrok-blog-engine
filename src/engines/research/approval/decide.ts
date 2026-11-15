import type { StatusChange, TopicStatus } from "@/schemas";
import { DECISIONS, type ApprovalStore, type Decision, type DecisionOutcome, type RefusalReason } from "./types";

export const NOTE_MAX_CHARS = 500;

/**
 * The ONLY status changes a human may make in M7. Everything else is refused.
 * `reopen` is the human override from file 01 (R6): it puts a rejected or deferred topic back on the shortlist,
 * so one wrong click cannot block a topic for 90 days with no way out. It always needs a note.
 */
export const TRANSITIONS: Readonly<
  Record<Decision, { from: readonly TopicStatus[]; to: TopicStatus; noteRequired: boolean }>
> = {
  approve: { from: ["shortlisted"], to: "approved", noteRequired: false },
  reject: { from: ["shortlisted"], to: "rejected", noteRequired: false },
  defer: { from: ["shortlisted"], to: "deferred", noteRequired: false },
  reopen: { from: ["rejected", "deferred"], to: "shortlisted", noteRequired: true },
};

export function parseDecision(value: unknown): Decision | null {
  return typeof value === "string" && (DECISIONS as readonly string[]).includes(value) ? (value as Decision) : null;
}

/** Control characters become spaces (notes are shown as text, never as markup); the ends are trimmed. */
export function cleanNote(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/[\u0000-\u001f\u007f]+/g, " ").trim();
}

export type DecisionPlan =
  | { ok: true; from: TopicStatus; to: TopicStatus; change: StatusChange }
  | { ok: false; reason: RefusalReason };

/** Pure. Decides whether a decision is allowed for the topic's CURRENT status and builds the history entry. */
export function planDecision(current: TopicStatus, decision: Decision, rawNote: unknown, now: Date): DecisionPlan {
  const rule = TRANSITIONS[decision];
  if (!rule.from.includes(current)) return { ok: false, reason: "not_allowed" };
  const note = cleanNote(rawNote);
  if (note.length > NOTE_MAX_CHARS) return { ok: false, reason: "note_too_long" };
  if (rule.noteRequired && note === "") return { ok: false, reason: "note_required" };
  const change: StatusChange = { from: current, to: rule.to, at: now, by: "admin", ...(note ? { note } : {}) };
  return { ok: true, from: current, to: rule.to, change };
}

/**
 * Read the status, check the rules, then write CONDITIONALLY on the status we read. A double click or a second
 * browser tab therefore cannot apply a decision twice or override a newer one (file 02: conditional updates).
 */
export async function applyDecision(
  store: ApprovalStore,
  args: { topicId: string; decision: Decision; note?: unknown; now: Date },
): Promise<DecisionOutcome> {
  const current = await store.getStatus(args.topicId);
  if (current === null) return { kind: "not_found" };
  const plan = planDecision(current, args.decision, args.note, args.now);
  if (!plan.ok) return { kind: "refused", reason: plan.reason, status: current };
  const result = await store.transition({
    topicId: args.topicId,
    from: plan.from,
    to: plan.to,
    change: plan.change,
    at: args.now,
  });
  if (result === "applied") {
    return { kind: "applied", decision: args.decision, from: plan.from, to: plan.to, at: args.now };
  }
  return { kind: "stale", status: await store.getStatus(args.topicId) };
}
