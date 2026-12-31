import type { StatusChange, TopicStatus } from "@/schemas";
import { NOTE_MAX_CHARS, cleanNote } from "./decide";
import type { ApprovalStore, RefusalReason } from "./types";

/**
 * What a human may do with a finished brief (file 03, B12 "packet preview"). Kept apart from the shortlist decisions in
 * decide.ts so those rules and their tests do not change.
 *  - queue:     "approve for writing". The topic is `queued`; Engine 2 will pick up queued topics.
 *  - send_back: not good enough. The topic returns to `approved` (the note says why) and waits; nothing re-runs by itself.
 */
export type PacketDecision = "queue" | "send_back";
export const PACKET_DECISIONS: readonly PacketDecision[] = ["queue", "send_back"];

export const PACKET_TRANSITIONS: Readonly<
  Record<PacketDecision, { from: readonly TopicStatus[]; to: TopicStatus; noteRequired: boolean }>
> = {
  queue: { from: ["brief_ready"], to: "queued", noteRequired: false },
  send_back: { from: ["brief_ready"], to: "approved", noteRequired: true },
};

export type PacketOutcome =
  | { kind: "applied"; decision: PacketDecision; to: TopicStatus; at: Date }
  | { kind: "refused"; reason: RefusalReason; status: TopicStatus }
  | { kind: "stale"; status: TopicStatus | null }
  | { kind: "not_found" };

export function parsePacketDecision(value: unknown): PacketDecision | null {
  return typeof value === "string" && (PACKET_DECISIONS as readonly string[]).includes(value) ? (value as PacketDecision) : null;
}

export async function applyPacketDecision(
  store: ApprovalStore,
  args: { topicId: string; packetVersion: number; decision: PacketDecision; note?: unknown; now: Date },
): Promise<PacketOutcome> {
  const current = await store.getStatus(args.topicId);
  if (current === null) return { kind: "not_found" };
  if (!Number.isSafeInteger(args.packetVersion) || args.packetVersion < 1) return { kind: "stale", status: current };
  const rule = PACKET_TRANSITIONS[args.decision];
  if (!rule.from.includes(current)) return { kind: "refused", reason: "not_allowed", status: current };
  const note = cleanNote(args.note);
  if (note.length > NOTE_MAX_CHARS) return { kind: "refused", reason: "note_too_long", status: current };
  if (rule.noteRequired && note === "") return { kind: "refused", reason: "note_required", status: current };
  const change: StatusChange = { from: current, to: rule.to, at: args.now, by: "admin", ...(note ? { note } : {}) };
  const result = await store.transition({ topicId: args.topicId, packetVersion: args.packetVersion, from: current, to: rule.to, change, at: args.now });
  if (result === "applied") return { kind: "applied", decision: args.decision, to: rule.to, at: args.now };
  return { kind: "stale", status: await store.getStatus(args.topicId) };
}
