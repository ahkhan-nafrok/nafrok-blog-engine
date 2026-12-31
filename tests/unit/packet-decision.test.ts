import { describe, expect, it } from "vitest";
import { applyPacketDecision, parsePacketDecision, PACKET_DECISIONS, PACKET_TRANSITIONS } from "@/engines/research/approval/packet-decide";
import type { TopicStatus } from "@/schemas";
import { MemoryApprovalStore } from "../helpers/memory-approval-store";

const T0 = new Date("2026-11-16T10:00:00Z");
const ALL: TopicStatus[] = ["candidate", "label_failed", "shortlisted", "approved", "brief_ready", "queued", "written", "published", "rejected", "deferred", "expired"];

const mk = (s: TopicStatus) => {
  const st = new MemoryApprovalStore();
  st.add("t1", s);
  return st;
};

describe("packet decisions", () => {
  it("parses only the two known decisions", () => {
    expect(parsePacketDecision("queue")).toBe("queue");
    expect(parsePacketDecision("approve")).toBeNull();
    expect(parsePacketDecision(undefined)).toBeNull();
    expect(Object.keys(PACKET_TRANSITIONS).sort()).toEqual([...PACKET_DECISIONS].sort());
  });

  it.each(PACKET_DECISIONS)("rejects a stale %s when a replacement brief is ready", async (decision) => {
    const store = mk("brief_ready");
    store.beforeTransition = () => { store.topics.get("t1")!.packetVersion = 2; };
    expect(await applyPacketDecision(store, { topicId: "t1", packetVersion: 1, decision, note: "reviewed", now: T0 })).toEqual({ kind: "stale", status: "brief_ready" });
    expect(store.topics.get("t1")!.history).toHaveLength(0);
  });

  it("works only from brief_ready", async () => {
    for (const s of ALL) {
      for (const d of PACKET_DECISIONS) {
        const store = mk(s);
        const out = await applyPacketDecision(store, { packetVersion: 1, topicId: "t1", decision: d, note: "because", now: T0 });
        expect(out.kind, `${d} from ${s}`).toBe(s === "brief_ready" ? "applied" : "refused");
      }
    }
  });

  it("queue moves to queued and records who and when; send_back needs a note and returns to approved", async () => {
    const q = mk("brief_ready");
    expect(await applyPacketDecision(q, { packetVersion: 1, topicId: "t1", decision: "queue", now: T0 })).toMatchObject({ kind: "applied", to: "queued" });
    expect(q.topics.get("t1")?.status).toBe("queued");
    expect(q.topics.get("t1")?.history.at(-1)).toMatchObject({ from: "brief_ready", to: "queued", by: "admin", at: T0 });

    const b = mk("brief_ready");
    expect(await applyPacketDecision(b, { packetVersion: 1, topicId: "t1", decision: "send_back", note: "  ", now: T0 })).toMatchObject({ kind: "refused", reason: "note_required" });
    expect(b.topics.get("t1")?.status).toBe("brief_ready");
    expect(await applyPacketDecision(b, { packetVersion: 1, topicId: "t1", decision: "send_back", note: "Too generic", now: T0 })).toMatchObject({ kind: "applied", to: "approved" });
    expect(b.topics.get("t1")?.history.at(-1)?.note).toBe("Too generic");
  });

  it("refuses an over-long note, reports a missing topic, and loses a race cleanly", async () => {
    const s = mk("brief_ready");
    expect(await applyPacketDecision(s, { packetVersion: 1, topicId: "t1", decision: "send_back", note: "x".repeat(501), now: T0 })).toMatchObject({ reason: "note_too_long" });
    expect(await applyPacketDecision(s, { packetVersion: 1, topicId: "nope", decision: "queue", now: T0 })).toEqual({ kind: "not_found" });
    const race = mk("brief_ready");
    race.beforeTransition = () => { race.topics.get("t1")!.status = "approved"; };
    expect(await applyPacketDecision(race, { packetVersion: 1, topicId: "t1", decision: "queue", now: T0 })).toMatchObject({ kind: "stale", status: "approved" });
    expect(race.topics.get("t1")?.history).toHaveLength(0);
  });
});
