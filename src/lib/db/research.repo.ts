import type { Collection } from "mongodb";
import type { Evidence, ResearchRunDoc, TopicDoc } from "@/schemas";
import type { ResearchStore, RunPatch } from "@/engines/research/phase-a/ports";
import type { LabelUpdate } from "@/engines/research/labelling/label";
import { MongoTopicStore, type TopicCollections } from "./topics.repo";

export type ResearchCollections = TopicCollections & { researchRuns: Collection<ResearchRunDoc> };

function isDuplicateKeyError(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: unknown }).code === 11000;
}

/**
 * The only code that writes `researchRuns` and the Phase A fields of `topics`.
 * Plain updates only (no aggregation pipelines), so model- or web-derived strings are always stored as data.
 */
export class MongoResearchStore extends MongoTopicStore implements ResearchStore {
  constructor(
    private readonly rcols: ResearchCollections,
    siteId: string,
  ) {
    super(rcols, siteId);
  }

  async startRun(a: Parameters<ResearchStore["startRun"]>[0]) {
    const doc: ResearchRunDoc = {
      _id: a.id,
      siteId: a.siteId,
      runKey: a.runKey,
      trigger: a.trigger,
      status: "running",
      startedAt: a.now,
      configVersions: a.configVersions,
      counts: {},
      serpCallsUsed: 0,
      serpCallsByTier: {},
      modelCalls: 0,
      inputTokens: 0,
      outputTokens: 0,
      estimatedCostUsd: 0,
      errors: [],
    };
    try {
      await this.rcols.researchRuns.insertOne(doc);
      return { run: doc, created: true };
    } catch (err) {
      if (!isDuplicateKeyError(err)) throw err;
      const existing = await this.rcols.researchRuns.findOne({ siteId: a.siteId, runKey: a.runKey });
      if (!existing) throw err;
      return { run: existing, created: false };
    }
  }

  getRunByKey(runKey: string) {
    return this.rcols.researchRuns.findOne({ siteId: this.siteId, runKey });
  }

  getRun(runId: string) {
    return this.rcols.researchRuns.findOne({ _id: runId, siteId: this.siteId });
  }

  async patchRun(runId: string, patch: RunPatch) {
    const set: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(patch)) if (v !== undefined) set[k] = v;
    const update: Record<string, unknown> = { $set: set };
    // A resumed run is running again: clear the old end time.
    if (patch.status === "running") update["$unset"] = { endedAt: "" };
    await this.rcols.researchRuns.updateOne({ _id: runId, siteId: this.siteId }, update);
  }

  async addRunError(runId: string, e: { step: string; message: string; at: Date }) {
    await this.rcols.researchRuns.updateOne({ _id: runId, siteId: this.siteId }, { $push: { errors: e } });
  }

  topicsForRun(runId: string) {
    return this.rcols.topics.find({ siteId: this.siteId, researchRunId: runId }).sort({ createdAt: 1, _id: 1 }).toArray();
  }

  async saveLabels(items: LabelUpdate[], allowTermMatch: Record<string, boolean>, at: Date) {
    if (items.length === 0) return;
    await this.rcols.topics.bulkWrite(
      items.map((i) => ({
        updateOne: {
          filter: { _id: i.topicId, siteId: this.siteId },
          update: {
            $set: {
              intent: i.intent,
              funnelStage: i.funnelStage,
              angle: i.angle,
              relevance: i.relevance,
              relevanceReason: i.relevanceReason,
              allowTermMatch: allowTermMatch[i.topicId] ?? false,
              updatedAt: at,
            },
          },
        },
      })),
      { ordered: false },
    );
  }

  async markLabelFailed(topicIds: string[], at: Date, note: string) {
    if (topicIds.length === 0) return;
    await this.rcols.topics.updateMany(
      { _id: { $in: topicIds }, siteId: this.siteId, status: "candidate" },
      {
        $set: { status: "label_failed", updatedAt: at },
        $push: { statusHistory: { from: "candidate", to: "label_failed", at, by: "system", note } },
      },
    );
  }

  async saveEvidence(topicId: string, evidence: Evidence[], competitionProxy: TopicDoc["competitionProxy"], at: Date) {
    const doc = await this.rcols.topics.findOne({ _id: topicId, siteId: this.siteId }, { projection: { evidence: 1 } });
    if (!doc) return;
    const kept = (doc.evidence ?? []).filter((x) => !evidence.some((e) => e.kind === x.kind && e.source === x.source));
    await this.rcols.topics.updateOne(
      { _id: topicId, siteId: this.siteId, status: { $in: ["candidate", "shortlisted"] } },
      { $set: { evidence: [...kept, ...evidence], ...(competitionProxy ? { competitionProxy } : {}), updatedAt: at } },
    );
  }

  async saveScores(items: Array<{ id: string; score: number; breakdown: TopicDoc["scoreBreakdown"]; reasons: string[] }>, at: Date) {
    if (items.length === 0) return;
    await this.rcols.topics.bulkWrite(
      items.map((i) => ({
        updateOne: {
          filter: { _id: i.id, siteId: this.siteId, status: { $in: ["candidate", "shortlisted"] } },
          update: { $set: { score: i.score, scoreBreakdown: i.breakdown, scoreReasons: i.reasons, updatedAt: at } },
        },
      })),
      { ordered: false },
    );
  }

  async applyShortlist(runId: string, topicIds: string[], at: Date) {
    await this.rcols.topics.updateMany(
      { siteId: this.siteId, researchRunId: runId, status: "shortlisted", _id: { $nin: topicIds } },
      {
        $set: { status: "candidate", updatedAt: at },
        $push: { statusHistory: { from: "shortlisted", to: "candidate", at, by: "system", note: "dropped from shortlist" } },
      },
    );
    if (topicIds.length === 0) return;
    await this.rcols.topics.updateMany(
      { siteId: this.siteId, researchRunId: runId, status: "candidate", _id: { $in: topicIds } },
      {
        $set: { status: "shortlisted", updatedAt: at },
        $push: { statusHistory: { from: "candidate", to: "shortlisted", at, by: "system", note: "weekly shortlist" } },
      },
    );
  }

  async runCounts(runId: string): Promise<Record<string, number>> {
    const counts: Record<string, number> = {};
    const screen = await this.rcols.screenings
      .aggregate<{ _id: { passed: boolean; ruleId: string }; n: number }>([
        { $match: { siteId: this.siteId, runId } },
        { $group: { _id: { passed: "$passed", ruleId: "$ruleId" }, n: { $sum: 1 } } },
      ])
      .toArray();
    let screened = 0;
    for (const r of screen) {
      screened += r.n;
      if (!r._id.passed) counts[`rejected_${r._id.ruleId}`] = (counts[`rejected_${r._id.ruleId}`] ?? 0) + r.n;
    }
    counts["screened"] = screened;
    const topics = await this.rcols.topics
      .aggregate<{ _id: string; n: number }>([
        { $match: { siteId: this.siteId, researchRunId: runId } },
        { $group: { _id: "$status", n: { $sum: 1 } } },
      ])
      .toArray();
    counts["topics"] = topics.reduce((a, t) => a + t.n, 0);
    for (const t of topics) counts[`status_${t._id}`] = t.n;
    counts["labelled"] = await this.rcols.topics.countDocuments({ siteId: this.siteId, researchRunId: runId, relevance: { $exists: true } });
    return counts;
  }
}
