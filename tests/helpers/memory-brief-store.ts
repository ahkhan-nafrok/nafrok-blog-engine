import type { BriefState, TopicDoc, TopicPacket } from "@/schemas";
import type { BriefStore } from "@/engines/research/phase-b/types";
import type { RegistryTopic } from "@/tools/registry/types";

/** In-memory twin of MongoBriefStore: same conditional rules (markBriefReady and recordBriefState need `approved`). */
export class MemoryBriefStore implements BriefStore {
  topics = new Map<string, TopicDoc>();
  packets: TopicPacket[] = [];

  async getTopic(id: string) {
    const t = this.topics.get(id);
    return t ? structuredClone(t) : null;
  }
  async loadExisting(): Promise<RegistryTopic[]> {
    return [...this.topics.values()].map((t) => ({
      _id: t._id, normKey: t.normKey, status: t.status, statusHistory: t.statusHistory, updatedAt: t.updatedAt,
      researchRunId: t.researchRunId, verdict: t.verdict,
      ...(t.slug ? { slug: t.slug } : {}),
      ...(t.clusterKey ? { clusterKey: t.clusterKey } : {}),
      ...(t.intent ? { intent: t.intent } : {}),
    }));
  }
  async latestPacketVersion(topicId: string) {
    return Math.max(0, ...this.packets.filter((p) => p.topicId === topicId).map((p) => p.packetVersion));
  }
  async insertPacket(p: TopicPacket) {
    if (this.packets.some((x) => x.topicId === p.topicId && x.packetVersion === p.packetVersion)) return "exists" as const;
    this.packets.push(structuredClone(p));
    return "inserted" as const;
  }
  async markBriefReady(a: { expectedUpdatedAt?: number | undefined; topicId: string; packetVersion: number; at: Date; note: string }) {
    const t = this.topics.get(a.topicId);
    if (!t || t.status !== "approved" || (a.expectedUpdatedAt !== undefined && t.updatedAt.getTime() !== a.expectedUpdatedAt)) return "stale" as const;
    t.statusHistory.push({ from: "approved", to: "brief_ready", at: a.at, by: "system", note: a.note });
    t.status = "brief_ready";
    t.updatedAt = a.at;
    t.brief = { outcome: "ready", at: a.at, reasons: [], packetVersion: a.packetVersion };
    return "applied" as const;
  }
  async recordBriefState(topicId: string, state: BriefState, expectedUpdatedAt?: number) {
    const t = this.topics.get(topicId);
    if (t && t.status === "approved" && (expectedUpdatedAt === undefined || t.updatedAt.getTime() === expectedUpdatedAt)) {
      t.brief = state;
      t.updatedAt = state.at;
    }
  }
}

export function makeTopic(over: Partial<TopicDoc> = {}): TopicDoc {
  const at = new Date("2026-11-10T10:00:00Z");
  return {
    _id: "top_11111111-1111-1111-1111-111111111111",
    siteId: "nafrok",
    displayKeyword: "erp for small business",
    normKey: "erp small business",
    type: "evergreen",
    intent: "commercial",
    funnelStage: "consideration",
    angle: "How an Indian SME decides whether ERP is worth it",
    sources: [{ kind: "seed", name: "seed", seedPhrase: "erp for small business", seenAt: at }],
    evidence: [{ kind: "serp_features", value: "people_also_ask", source: "SERP", retrievedAt: at }],
    relevance: 5,
    competitionProxy: { value: 0.6, method: "share of heavy domains in top 10", heavyDomainCount: 2 },
    score: 70,
    scoreBreakdown: [],
    scoreReasons: ["Relevance 5 of 5"],
    verdict: { verdict: "OK", ruleId: "NONE", matchedTopicIds: [], similarity: null },
    status: "approved",
    statusHistory: [{ from: "shortlisted", to: "approved", at, by: "admin" }],
    timeSensitive: false,
    needsPrimarySource: false,
    researchRunId: "run_1",
    createdAt: at,
    updatedAt: at,
    ...over,
  };
}
