import { describe, expect, it } from "vitest";
import {
  NOTE_MAX_CHARS,
  TRANSITIONS,
  applyDecision,
  cleanNote,
  parseDecision,
  planDecision,
} from "@/engines/research/approval/decide";
import { DECISIONS } from "@/engines/research/approval/types";
import type { TopicStatus } from "@/schemas";
import { checkCandidate, type ExistingTopic } from "@/tools/registry/check";
import { MemoryApprovalStore } from "../helpers/memory-approval-store";

const T0 = new Date("2026-11-13T10:00:00Z");
const ALL: TopicStatus[] = [
  "candidate", "label_failed", "shortlisted", "approved", "brief_ready", "queued", "written", "published",
  "rejected", "deferred", "expired",
];
const THRESHOLDS = { nearDuplicateMin: 0.8, cannibalizationMin: 0.6, rejectedCooldownDays: 90, deferredResurfaceDays: 30 };
const days = (n: number) => new Date(T0.getTime() + n * 86_400_000);

describe("planDecision: which human decisions are allowed", () => {
  it("allows approve, reject and defer only from shortlisted", () => {
    for (const d of ["approve", "reject", "defer"] as const) {
      for (const s of ALL) {
        const plan = planDecision(s, d, "", T0);
        expect(plan.ok, `${d} from ${s}`).toBe(s === "shortlisted");
      }
    }
  });

  it("allows reopen only from rejected or deferred, and only with a note", () => {
    for (const s of ALL) {
      const withNote = planDecision(s, "reopen", "reviewed again", T0);
      expect(withNote.ok, `reopen from ${s}`).toBe(s === "rejected" || s === "deferred");
    }
    expect(planDecision("rejected", "reopen", "", T0)).toEqual({ ok: false, reason: "note_required" });
    expect(planDecision("rejected", "reopen", "   \n ", T0)).toEqual({ ok: false, reason: "note_required" });
  });

  it("never lets a human touch statuses owned by later stages", () => {
    for (const s of ["brief_ready", "queued", "written", "published", "approved", "candidate"] as TopicStatus[]) {
      for (const d of DECISIONS) expect(planDecision(s, d, "note", T0).ok, `${d} from ${s}`).toBe(false);
    }
  });

  it("builds an admin history entry with from, to, time and the cleaned note", () => {
    const plan = planDecision("shortlisted", "reject", "  too   generic\u0000  ", T0);
    expect(plan).toEqual({
      ok: true,
      from: "shortlisted",
      to: "rejected",
      change: { from: "shortlisted", to: "rejected", at: T0, by: "admin", note: "too   generic" },
    });
  });

  it("omits the note key when there is no note", () => {
    const plan = planDecision("shortlisted", "approve", undefined, T0);
    expect(plan.ok && "note" in plan.change).toBe(false);
  });

  it("refuses a note over the limit instead of silently cutting it", () => {
    expect(planDecision("shortlisted", "approve", "x".repeat(NOTE_MAX_CHARS), T0).ok).toBe(true);
    expect(planDecision("shortlisted", "approve", "x".repeat(NOTE_MAX_CHARS + 1), T0)).toEqual({ ok: false, reason: "note_too_long" });
  });

  it("covers every decision with a rule", () => {
    expect(Object.keys(TRANSITIONS).sort()).toEqual([...DECISIONS].sort());
  });

  it("parses decisions strictly and cleans odd note input", () => {
    expect(parseDecision("approve")).toBe("approve");
    expect(parseDecision("APPROVE")).toBeNull();
    expect(parseDecision("publish")).toBeNull();
    expect(parseDecision(undefined)).toBeNull();
    expect(cleanNote(42)).toBe("");
    expect(cleanNote("a\r\nb\tc")).toBe("a b c");
  });
});

describe("applyDecision: conditional, race-safe writes", () => {
  it("applies a decision and records who, when and why", async () => {
    const store = new MemoryApprovalStore();
    store.add("top_1", "shortlisted");
    const out = await applyDecision(store, { topicId: "top_1", decision: "approve", note: "good fit", now: T0 });
    expect(out).toEqual({ kind: "applied", decision: "approve", from: "shortlisted", to: "approved", at: T0 });
    const t = store.topics.get("top_1");
    expect(t?.status).toBe("approved");
    expect(t?.updatedAt).toEqual(T0);
    expect(t?.history).toEqual([{ from: "shortlisted", to: "approved", at: T0, by: "admin", note: "good fit" }]);
  });

  it("a double click applies once: the second call is refused and writes nothing", async () => {
    const store = new MemoryApprovalStore();
    store.add("top_1", "shortlisted");
    await applyDecision(store, { topicId: "top_1", decision: "approve", now: T0 });
    const second = await applyDecision(store, { topicId: "top_1", decision: "approve", now: days(0) });
    expect(second).toEqual({ kind: "refused", reason: "not_allowed", status: "approved" });
    expect(store.topics.get("top_1")?.history).toHaveLength(1);
  });

  it("loses a race safely: another tab rejected the topic between our read and our write", async () => {
    const store = new MemoryApprovalStore();
    store.add("top_1", "shortlisted");
    store.beforeTransition = () => {
      const t = store.topics.get("top_1");
      if (t) t.status = "rejected";
    };
    const out = await applyDecision(store, { topicId: "top_1", decision: "approve", now: T0 });
    expect(out).toEqual({ kind: "stale", status: "rejected" });
    expect(store.topics.get("top_1")?.status).toBe("rejected");
    expect(store.topics.get("top_1")?.history).toHaveLength(0);
  });

  it("reports an unknown topic without writing", async () => {
    const store = new MemoryApprovalStore();
    expect(await applyDecision(store, { topicId: "nope", decision: "approve", now: T0 })).toEqual({ kind: "not_found" });
  });

  it("refuses rules violations before any write", async () => {
    const store = new MemoryApprovalStore();
    store.add("top_1", "rejected");
    expect(await applyDecision(store, { topicId: "top_1", decision: "reopen", now: T0 })).toEqual({
      kind: "refused",
      reason: "note_required",
      status: "rejected",
    });
    expect(store.topics.get("top_1")?.history).toHaveLength(0);
  });
});

describe("contract with the Topic Registry (rule R6)", () => {
  /** What the registry sees for a topic after human decisions. */
  const asExisting = (store: MemoryApprovalStore, id: string, normKey: string, created: Date): ExistingTopic => {
    const t = store.topics.get(id);
    if (!t) throw new Error("missing");
    return { _id: id, normKey, status: t.status, statusHistory: t.history, updatedAt: t.updatedAt ?? created };
  };

  it("a rejection blocks the same keyword for 90 days, then lets it resurface", async () => {
    const store = new MemoryApprovalStore();
    store.add("top_1", "shortlisted");
    await applyDecision(store, { topicId: "top_1", decision: "reject", now: T0 });
    const existing = [asExisting(store, "top_1", "erp cost", T0)];
    expect(checkCandidate({ normKey: "erp cost" }, existing, THRESHOLDS, days(10)).verdict).toBe("COOLDOWN");
    expect(checkCandidate({ normKey: "erp cost" }, existing, THRESHOLDS, days(89)).verdict).toBe("COOLDOWN");
    expect(checkCandidate({ normKey: "erp cost" }, existing, THRESHOLDS, days(91)).verdict).toBe("RESURFACE");
  });

  it("a deferral resurfaces after 30 days", async () => {
    const store = new MemoryApprovalStore();
    store.add("top_1", "shortlisted");
    await applyDecision(store, { topicId: "top_1", decision: "defer", now: T0 });
    const existing = [asExisting(store, "top_1", "erp cost", T0)];
    expect(checkCandidate({ normKey: "erp cost" }, existing, THRESHOLDS, days(5)).verdict).toBe("COOLDOWN");
    expect(checkCandidate({ normKey: "erp cost" }, existing, THRESHOLDS, days(31)).verdict).toBe("RESURFACE");
  });

  it("reopening (the human override) makes the topic live again, so it is a duplicate, not a cooldown", async () => {
    const store = new MemoryApprovalStore();
    store.add("top_1", "shortlisted");
    await applyDecision(store, { topicId: "top_1", decision: "reject", now: T0 });
    await applyDecision(store, { topicId: "top_1", decision: "reopen", note: "rejected by mistake", now: days(1) });
    expect(store.topics.get("top_1")?.status).toBe("shortlisted");
    const existing = [asExisting(store, "top_1", "erp cost", T0)];
    const res = checkCandidate({ normKey: "erp cost" }, existing, THRESHOLDS, days(2));
    expect(res.verdict).toBe("DUPLICATE");
    expect(res.ruleId).toBe("R2");
  });

  it("an approved topic stays 'live' for the registry (no duplicate of an in-flight topic)", async () => {
    const store = new MemoryApprovalStore();
    store.add("top_1", "shortlisted");
    await applyDecision(store, { topicId: "top_1", decision: "approve", now: T0 });
    const existing = [asExisting(store, "top_1", "erp cost", T0)];
    expect(checkCandidate({ normKey: "erp cost" }, existing, THRESHOLDS, days(200)).verdict).toBe("DUPLICATE");
  });
});
