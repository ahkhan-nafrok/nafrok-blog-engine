import type { StatusChange, TopicStatus } from "@/schemas";
import type { ApprovalStore } from "@/engines/research/approval/types";

/** In-memory twin of MongoApprovalStore for unit tests (same conditional semantics). */
export class MemoryApprovalStore implements ApprovalStore {
  topics = new Map<string, { status: TopicStatus; packetVersion: number; history: StatusChange[]; updatedAt: Date | null }>();
  /** Test hook: runs once, right before the next `transition`, to simulate another writer winning the race. */
  beforeTransition: (() => void) | null = null;

  add(topicId: string, status: TopicStatus): void {
    this.topics.set(topicId, { status, packetVersion: 1, history: [], updatedAt: null });
  }

  async getStatus(topicId: string): Promise<TopicStatus | null> {
    return this.topics.get(topicId)?.status ?? null;
  }

  async transition(args: {
    topicId: string;
    packetVersion?: number;
    from: TopicStatus;
    to: TopicStatus;
    change: StatusChange;
    at: Date;
  }): Promise<"applied" | "stale"> {
    if (this.beforeTransition) {
      const hook = this.beforeTransition;
      this.beforeTransition = null;
      hook();
    }
    const t = this.topics.get(args.topicId);
    if (!t || t.status !== args.from || (args.from === "brief_ready" && t.packetVersion !== args.packetVersion)) return "stale";
    t.status = args.to;
    t.updatedAt = args.at;
    t.history.push(args.change);
    return "applied";
  }
}
