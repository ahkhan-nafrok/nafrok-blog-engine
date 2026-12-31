import type { PacketSource, QueuedTopic } from "@/engines/writer/ports";
import type { TopicPacket } from "@/schemas/topic-packet";
import type { Collections } from "./collections";

type SourceCollections = Pick<Collections, "topics" | "topicPackets">;

export class MongoPacketSource implements PacketSource {
  constructor(private readonly cols: SourceCollections, private readonly siteId: string) {}
  async getTopic(topicId: string): Promise<QueuedTopic | null> {
    const t = await this.cols.topics.findOne({ _id: topicId, siteId: this.siteId }, { projection: { brief: 1, _id: 1, siteId: 1, displayKeyword: 1, status: 1, updatedAt: 1 } });
    return t ? { topicId: t._id, packetVersion: t.brief?.outcome === "ready" ? t.brief.packetVersion : undefined, siteId: t.siteId, displayKeyword: t.displayKeyword, status: t.status, updatedAt: t.updatedAt } : null;
  }
  async listQueued(limit: number): Promise<QueuedTopic[]> {
    const rows = await this.cols.topics.find({ siteId: this.siteId, status: "queued" }, { projection: { brief: 1, _id: 1, siteId: 1, displayKeyword: 1, status: 1, updatedAt: 1 } }).sort({ updatedAt: -1 }).limit(limit).toArray();
    return rows.map((t) => ({ topicId: t._id, packetVersion: t.brief?.outcome === "ready" ? t.brief.packetVersion : undefined, siteId: t.siteId, displayKeyword: t.displayKeyword, status: t.status, updatedAt: t.updatedAt }));
  }
  getLatestPacket(topicId: string): Promise<TopicPacket | null> {
    return this.cols.topicPackets.find({ topicId, siteId: this.siteId }).sort({ packetVersion: -1 }).limit(1).next();
  }
  getPacket(topicId: string, packetVersion: number): Promise<TopicPacket | null> {
    return this.cols.topicPackets.findOne({ topicId, packetVersion, siteId: this.siteId });
  }
  async markWritten(a: { topicId: string; articleId: string; at: Date; note: string }): Promise<"applied" | "stale"> {
    const res = await this.cols.topics.updateOne({ _id: a.topicId, siteId: this.siteId, status: "queued" }, { $set: { status: "written", updatedAt: a.at }, $push: { statusHistory: { from: "queued", to: "written", at: a.at, by: "system", note: `${a.note} (${a.articleId})`.slice(0, 400) } } } as never);
    return res.matchedCount === 1 ? "applied" : "stale";
  }
}
