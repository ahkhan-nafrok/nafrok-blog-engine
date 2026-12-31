import type { BriefState, TopicDoc, TopicPacket } from "@/schemas";
import type { BriefStore } from "@/engines/research/phase-b/types";
import type { RegistryTopic } from "@/tools/registry/types";
import type { Collections } from "./collections";
import { MongoTopicStore } from "./topics.repo";

export type BriefListing = { topic: TopicDoc };

function isDuplicateKeyError(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: unknown }).code === 11000;
}

/**
 * The only code that writes topic packets and the Phase B state of a topic.
 * Moving a topic on (approved -> brief_ready) is CONDITIONAL on `approved`, and a failed attempt is recorded only
 * while the topic is still `approved`, so a late or repeated step can never overwrite a newer human decision.
 */
export class MongoBriefStore implements BriefStore {
  private readonly registry: MongoTopicStore;

  constructor(
    private readonly cols: Collections,
    private readonly siteId: string,
  ) {
    this.registry = new MongoTopicStore({ topics: cols.topics, screenings: cols.screenings }, siteId);
  }

  getTopic(topicId: string): Promise<TopicDoc | null> {
    return this.cols.topics.findOne({ _id: topicId, siteId: this.siteId });
  }

  loadExisting(): Promise<RegistryTopic[]> {
    return this.registry.loadExisting();
  }

  async latestPacketVersion(topicId: string): Promise<number> {
    const row = await this.cols.topicPackets
      .find({ topicId, siteId: this.siteId }, { projection: { packetVersion: 1 } })
      .sort({ packetVersion: -1 })
      .limit(1)
      .next();
    return row?.packetVersion ?? 0;
  }

  async insertPacket(packet: TopicPacket): Promise<"inserted" | "exists"> {
    try {
      await this.cols.topicPackets.insertOne(packet);
      return "inserted";
    } catch (err) {
      if (isDuplicateKeyError(err)) return "exists";
      throw err;
    }
  }

  async markBriefReady(a: { expectedUpdatedAt?: number | undefined; topicId: string; packetVersion: number; at: Date; note: string }): Promise<"applied" | "stale"> {
    const brief: BriefState = { outcome: "ready", at: a.at, reasons: [], packetVersion: a.packetVersion };
    const res = await this.cols.topics.updateOne(
      { _id: a.topicId, siteId: this.siteId, status: "approved", ...(a.expectedUpdatedAt === undefined ? {} : { updatedAt: new Date(a.expectedUpdatedAt) }) },
      {
        $unset: { pendingBriefAt: "" },
        $set: { status: "brief_ready", updatedAt: a.at, brief },
        $push: { statusHistory: { from: "approved", to: "brief_ready", at: a.at, by: "system", note: a.note } },
      },
    );
    return res.matchedCount === 1 ? "applied" : "stale";
  }

  async recordBriefState(topicId: string, state: BriefState, expectedUpdatedAt?: number): Promise<void> {
    await this.cols.topics.updateOne(
      { _id: topicId, siteId: this.siteId, status: "approved", ...(expectedUpdatedAt === undefined ? {} : { updatedAt: new Date(expectedUpdatedAt) }) },
      { $unset: { pendingBriefAt: "" }, $set: { brief: state, updatedAt: state.at } },
    );
  }

  // ---- read side of the Briefs pages ----

  /** Topics that are waiting for a brief, have one to read, or were sent to writing, newest change first. */
  async listBriefTopics(limit = 60): Promise<BriefListing[]> {
    const rows = await this.cols.topics
      .find({ siteId: this.siteId, status: { $in: ["approved", "brief_ready", "queued"] } })
      .sort({ updatedAt: -1 })
      .limit(limit)
      .toArray();
    return rows.map((topic) => ({ topic }));
  }

  getPacket(topicId: string, packetVersion: number) {
    return this.cols.topicPackets.findOne({ siteId: this.siteId, topicId, packetVersion });
  }

  async getLatestPacket(topicId: string): Promise<TopicPacket | null> {
    return this.cols.topicPackets.find({ topicId, siteId: this.siteId }).sort({ packetVersion: -1 }).limit(1).next();
  }

  async countByStatus(status: TopicDoc["status"]): Promise<number> {
    return this.cols.topics.countDocuments({ siteId: this.siteId, status });
  }
}
