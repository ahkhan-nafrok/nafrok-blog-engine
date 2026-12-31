import type { Evidence, ResearchRunDoc, TopicDoc } from "@/schemas";
import type { ResearchStore, RunPatch } from "@/engines/research/phase-a/ports";
import type { LabelUpdate } from "@/engines/research/labelling/label";
import { MemoryTopicStore } from "./memory-topic-store";

/** In-memory ResearchStore with the same semantics as MongoResearchStore. */
export class MemoryResearchStore extends MemoryTopicStore implements ResearchStore {
  runs = new Map<string, ResearchRunDoc>();

  async startRun(a: Parameters<ResearchStore["startRun"]>[0]) {
    const existing = [...this.runs.values()].find((r) => r.siteId === a.siteId && r.runKey === a.runKey);
    if (existing) return { run: structuredClone(existing), created: false };
    const run: ResearchRunDoc = {
      _id: a.id, siteId: a.siteId, runKey: a.runKey, trigger: a.trigger, status: "running", startedAt: a.now,
      configVersions: a.configVersions, counts: {}, serpCallsUsed: 0, serpCallsByTier: {}, modelCalls: 0,
      inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0, errors: [],
    };
    this.runs.set(run._id, run);
    return { run: structuredClone(run), created: true };
  }
  async getRunByKey(runKey: string) {
    return structuredClone([...this.runs.values()].find(r => r.runKey === runKey) ?? null);
  }
  async getRun(id: string) {
    const r = this.runs.get(id);
    return r ? structuredClone(r) : null;
  }
  async patchRun(id: string, patch: RunPatch) {
    const r = this.runs.get(id);
    if (!r) return;
    for (const [k, v] of Object.entries(patch)) if (v !== undefined) (r as Record<string, unknown>)[k] = v;
    if (patch.status === "running") delete r.endedAt;
  }
  async addRunError(id: string, e: { step: string; message: string; at: Date }) {
    this.runs.get(id)?.errors.push(e);
  }
  async expireStaleCandidates(cutoff: Date, now: Date = new Date()) {
    let n = 0;
    for (const t of this.topics.values()) {
      if ((t.status === "candidate" || t.status === "label_failed") && t.updatedAt < cutoff) {
        t.statusHistory.push({ from: t.status, to: "expired", at: now, by: "system", note: "stale candidate" });
        t.status = "expired";
        t.updatedAt = now;
        n++;
      }
    }
    return n;
  }
  async topicsForRun(runId: string) {
    return [...this.topics.values()].filter((t) => t.researchRunId === runId).map((t) => structuredClone(t));
  }
  async saveLabels(items: LabelUpdate[], allow: Record<string, boolean>, at: Date) {
    for (const i of items) {
      const t = this.topics.get(i.topicId);
      if (!t) continue;
      Object.assign(t, { intent: i.intent, funnelStage: i.funnelStage, angle: i.angle, relevance: i.relevance, relevanceReason: i.relevanceReason, allowTermMatch: allow[i.topicId] ?? false, updatedAt: at });
    }
  }
  async markLabelFailed(ids: string[], at: Date, note: string) {
    for (const id of ids) {
      const t = this.topics.get(id);
      if (!t || t.status !== "candidate") continue;
      t.statusHistory.push({ from: "candidate", to: "label_failed", at, by: "system", note });
      t.status = "label_failed";
      t.updatedAt = at;
    }
  }
  async saveEvidence(id: string, evidence: Evidence[], proxy: TopicDoc["competitionProxy"], at: Date) {
    const t = this.topics.get(id);
    if (!t || !["candidate", "shortlisted"].includes(t.status)) return;
    t.evidence = [...t.evidence.filter((x) => !evidence.some((e) => e.kind === x.kind && e.source === x.source)), ...evidence];
    if (proxy) t.competitionProxy = proxy;
    t.updatedAt = at;
  }
  async saveScores(items: Array<{ id: string; score: number; breakdown: TopicDoc["scoreBreakdown"]; reasons: string[] }>, at: Date) {
    for (const i of items) {
      const t = this.topics.get(i.id);
      if (t && ["candidate", "shortlisted"].includes(t.status)) Object.assign(t, { score: i.score, scoreBreakdown: i.breakdown, scoreReasons: i.reasons, updatedAt: at });
    }
  }
  async applyShortlist(runId: string, ids: string[], at: Date) {
    for (const t of this.topics.values()) {
      if (t.researchRunId !== runId) continue;
      if (t.status === "shortlisted" && !ids.includes(t._id)) {
        t.statusHistory.push({ from: "shortlisted", to: "candidate", at, by: "system", note: "dropped from shortlist" });
        t.status = "candidate";
        t.updatedAt = at;
      } else if (t.status === "candidate" && ids.includes(t._id)) {
        t.statusHistory.push({ from: "candidate", to: "shortlisted", at, by: "system", note: "weekly shortlist" });
        t.status = "shortlisted";
        t.updatedAt = at;
      }
    }
  }
  async runCounts(runId: string) {
    const counts: Record<string, number> = {};
    let screened = 0;
    for (const s of this.screenings.values()) {
      if (s.runId !== runId) continue;
      screened++;
      if (!s.passed) counts[`rejected_${s.ruleId}`] = (counts[`rejected_${s.ruleId}`] ?? 0) + 1;
    }
    counts["screened"] = screened;
    const mine = [...this.topics.values()].filter((t) => t.researchRunId === runId);
    counts["topics"] = mine.length;
    for (const t of mine) counts[`status_${t.status}`] = (counts[`status_${t.status}`] ?? 0) + 1;
    counts["labelled"] = mine.filter((t) => t.relevance !== undefined).length;
    return counts;
  }
}
