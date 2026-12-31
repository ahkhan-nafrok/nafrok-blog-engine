import type { Evidence, RegistryResult, ScreeningDoc, SourceRef, TopicDoc } from "@/schemas";
import type { RegistryStore, RegistryTopic } from "@/tools/registry/types";

/** In-memory RegistryStore with the same semantics as MongoTopicStore (unique normKey, idempotent screenings). */
export class MemoryTopicStore implements RegistryStore {
  topics = new Map<string, TopicDoc>();
  screenings = new Map<string, ScreeningDoc>();
  forceExists = false;

  async loadExisting(): Promise<RegistryTopic[]> {
    return [...this.topics.values()].map((t) => ({
      _id: t._id, normKey: t.normKey, status: t.status, statusHistory: t.statusHistory,
      updatedAt: t.updatedAt, researchRunId: t.researchRunId, verdict: t.verdict,
      ...(t.slug ? { slug: t.slug } : {}),
      ...(t.clusterKey ? { clusterKey: t.clusterKey } : {}),
    }));
  }
  async insertTopic(doc: TopicDoc) {
    if (this.forceExists) return "exists" as const;
    if ([...this.topics.values()].some((t) => t.normKey === doc.normKey)) return "exists" as const;
    this.topics.set(doc._id, structuredClone(doc));
    return "inserted" as const;
  }
  async reviveTopic(a: { id: string; runId: string; sources: SourceRef[]; verdict: RegistryResult; at: Date }) {
    const t = this.topics.get(a.id);
    if (!t || !["rejected", "deferred", "expired"].includes(t.status)) return false;
    t.statusHistory.push({ from: t.status, to: "candidate", at: a.at, by: "system" });
    t.status = "candidate";
    t.researchRunId = a.runId;
    delete t.competitionProxy;
    t.verdict = a.verdict;
    t.updatedAt = a.at;
    t.sources.push(...a.sources);
    return true;
  }
  async addSources(a: { id: string; sources: SourceRef[]; evidence: Evidence[]; at: Date }) {
    const t = this.topics.get(a.id);
    if (!t) return;
    const same = (x: SourceRef, y: SourceRef) =>
      x.kind === y.kind && x.name === y.name && x.seedPhrase === y.seedPhrase && x.url === y.url;
    for (const s of a.sources) if (!t.sources.some((e) => same(e, s))) t.sources.push(s);
    for (const e of a.evidence)
      if (!t.evidence.some((x) => x.kind === e.kind && x.source === e.source)) t.evidence.push(e);
    t.updatedAt = a.at;
  }
  async relabelTopic(a: { id: string; runId: string; sources: SourceRef[]; at: Date }) {
    const t = this.topics.get(a.id);
    if (!t || t.status !== "label_failed") return false;
    t.statusHistory.push({ from: "label_failed", to: "candidate", at: a.at, by: "system", note: "labelling retried" });
    t.status = "candidate";
    t.researchRunId = a.runId;
    t.updatedAt = a.at;
    await this.addSources({ id: a.id, sources: a.sources, evidence: [], at: a.at });
    return true;
  }
  async recordScreenings(docs: ScreeningDoc[]) {
    for (const d of docs) if (!this.screenings.has(d._id)) this.screenings.set(d._id, d);
  }
  /** Test helper: seed an existing topic. */
  seed(p: { id: string; normKey: string; status: TopicDoc["status"]; at: Date; runId?: string; clusterKey?: string; intent?: TopicDoc["intent"] }) {
    this.topics.set(p.id, {
      _id: p.id, siteId: "nafrok", displayKeyword: p.normKey, normKey: p.normKey, type: "evergreen",
      sources: [{ kind: "seed", name: "seed", seenAt: p.at }], evidence: [], scoreBreakdown: [], scoreReasons: [],
      status: p.status, statusHistory: [{ from: null, to: p.status, at: p.at, by: "system" }],
      timeSensitive: false, needsPrimarySource: false, researchRunId: p.runId ?? "run_old",
      createdAt: p.at, updatedAt: p.at,
      ...(p.clusterKey ? { clusterKey: p.clusterKey } : {}),
      ...(p.intent ? { intent: p.intent } : {}),
    });
  }
}
