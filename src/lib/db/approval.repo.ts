import type { Collection } from "mongodb";
import type { ResearchRunDoc, StatusChange, TopicDoc, TopicStatus } from "@/schemas";
import type { ApprovalStore } from "@/engines/research/approval/types";

export type TopicWithRun = { topic: TopicDoc; runKey: string | null };

export type TopicsPage = {
  /** Waiting for a human decision, best score first. */
  shortlist: TopicWithRun[];
  /** Latest human decisions (approved, rejected, deferred), newest first. */
  decided: TopicWithRun[];
};

/**
 * The only code that applies a human decision to `topics`.
 * The write is CONDITIONAL on the status the caller read: it matches only while the topic is still in `from`
 * (file 02, section 3.4). The registry reads the last `statusHistory` entry for its cooldowns (rule R6),
 * so every change appends one and bumps `updatedAt`.
 */
export class MongoApprovalStore implements ApprovalStore {
  constructor(
    private readonly topics: Collection<TopicDoc>,
    private readonly runs: Collection<ResearchRunDoc>,
    private readonly siteId: string,
  ) {}

  async getStatus(topicId: string): Promise<TopicStatus | null> {
    const row = await this.topics.findOne({ _id: topicId, siteId: this.siteId }, { projection: { status: 1 } });
    return row?.status ?? null;
  }

  async transition(args: {
    topicId: string;
    packetVersion?: number;
    from: TopicStatus;
    to: TopicStatus;
    change: StatusChange;
    at: Date;
  }): Promise<"applied" | "stale"> {
    const res = await this.topics.updateOne(
      { _id: args.topicId, siteId: this.siteId, status: args.from,
        ...(args.from === "brief_ready" ? { "brief.outcome": "ready", "brief.packetVersion": args.packetVersion ?? -1 } : {}),
      },
      { $set: { status: args.to, updatedAt: args.at, ...(args.from === "shortlisted" && args.to === "approved" ? { pendingBriefAt: args.at } : {}) }, $push: { statusHistory: args.change } },
    );
    return res.matchedCount === 1 ? "applied" : "stale";
  }

  /** Only new approvals awaiting delivery. Failed briefs and human send-backs wait for manual action. */
  async pendingBriefs(now: Date) {
    const rows = await this.topics.find({
      siteId: this.siteId, status: "approved", pendingBriefAt: { $lte: new Date(now.getTime() - 60_000) },
      $expr: { $eq: ["$pendingBriefAt", "$updatedAt"] },
    }, { projection: { _id: 1, pendingBriefAt: 1 } }).sort({ updatedAt: 1 }).limit(5).toArray();
    return rows.map(row => ({ topicId: row._id, at: row.pendingBriefAt!.getTime() }));
  }

  async markDelivered(topicId: string, at: Date) {
    await this.topics.updateOne({ _id: topicId, siteId: this.siteId, pendingBriefAt: at }, { $unset: { pendingBriefAt: "" } });
  }

  /** Read side of the topics page. Small by design (the shortlist is at most a few dozen rows). */
  async loadTopicsPage(limits: { shortlist?: number; decided?: number } = {}): Promise<TopicsPage> {
    const [shortlist, decided] = await Promise.all([
      this.topics
        .find({ siteId: this.siteId, status: "shortlisted" })
        .sort({ score: -1, displayKeyword: 1 })
        .limit(limits.shortlist ?? 200)
        .toArray(),
      this.topics
        .find({ siteId: this.siteId, status: { $in: ["approved", "rejected", "deferred"] } })
        .sort({ updatedAt: -1 })
        .limit(limits.decided ?? 30)
        .toArray(),
    ]);
    const runIds = [...new Set([...shortlist, ...decided].map((t) => t.researchRunId))];
    const runs = runIds.length
      ? await this.runs.find({ siteId: this.siteId, _id: { $in: runIds } }, { projection: { runKey: 1 } }).toArray()
      : [];
    const keyById = new Map(runs.map((r) => [r._id, r.runKey]));
    const join = (t: TopicDoc): TopicWithRun => ({ topic: t, runKey: keyById.get(t.researchRunId) ?? null });
    return { shortlist: shortlist.map(join), decided: decided.map(join) };
  }
}
