import type { Collection } from "mongodb";
import type { Evidence, RegistryResult, ScreeningDoc, SourceRef, TopicDoc } from "@/schemas";
import type { RegistryStore, RegistryTopic } from "@/tools/registry/types";

export type TopicCollections = {
  topics: Collection<TopicDoc>;
  screenings: Collection<ScreeningDoc>;
};

const REVIVABLE = ["rejected", "deferred", "expired"] as const;

function isDuplicateKeyError(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: unknown }).code === 11000;
}

/**
 * The only code that writes `topics` and `screenings` for the registry.
 * loadExisting reads every topic of the site (id, key, status fields only). That is fine for thousands of topics;
 * if the registry grows far past that, narrow it to a normKey-prefix query before changing the rules.
 */
export class MongoTopicStore implements RegistryStore {
  constructor(
    protected readonly cols: TopicCollections,
    protected readonly siteId: string,
  ) {}

  async loadExisting(): Promise<RegistryTopic[]> {
    const rows = await this.cols.topics
      .find(
        { siteId: this.siteId },
        {
          projection: {
            _id: 1, normKey: 1, slug: 1, clusterKey: 1, intent: 1,
            status: 1, statusHistory: 1, updatedAt: 1, researchRunId: 1, verdict: 1,
          },
        },
      )
      .toArray();
    return rows.map((r) => ({
      _id: r._id,
      normKey: r.normKey,
      status: r.status,
      statusHistory: r.statusHistory ?? [],
      updatedAt: r.updatedAt,
      researchRunId: r.researchRunId,
      verdict: r.verdict,
      ...(r.slug ? { slug: r.slug } : {}),
      ...(r.clusterKey ? { clusterKey: r.clusterKey } : {}),
      ...(r.intent ? { intent: r.intent } : {}),
    }));
  }

  async insertTopic(doc: TopicDoc): Promise<"inserted" | "exists"> {
    try {
      await this.cols.topics.insertOne(doc);
      return "inserted";
    } catch (err) {
      if (isDuplicateKeyError(err)) return "exists";
      throw err;
    }
  }

  async reviveTopic(args: {
    id: string;
    runId: string;
    sources: SourceRef[];
    verdict: RegistryResult;
    at: Date;
  }): Promise<boolean> {
    const current = await this.cols.topics.findOne(
      { _id: args.id, siteId: this.siteId, status: { $in: [...REVIVABLE] } },
      { projection: { status: 1 } },
    );
    if (!current) return false;
    // Conditional on the status we just read, so a concurrent change makes this a no-op instead of a overwrite.
    const res = await this.cols.topics.updateOne(
      { _id: args.id, siteId: this.siteId, status: current.status },
      {
        // Previous SERP evidence is historical and must not skip measurement on revival.
        $unset: { competitionProxy: "" },
        $set: { status: "candidate", researchRunId: args.runId, verdict: args.verdict, updatedAt: args.at },
        $push: {
          statusHistory: {
            from: current.status,
            to: "candidate",
            at: args.at,
            by: "system",
            note: "resurfaced by research run",
          },
          sources: { $each: args.sources },
        },
      },
    );
    return res.modifiedCount === 1;
  }

  async addSources(args: { id: string; sources: SourceRef[]; evidence: Evidence[]; at: Date }): Promise<void> {
    const doc = await this.cols.topics.findOne(
      { _id: args.id, siteId: this.siteId },
      { projection: { sources: 1, evidence: 1 } },
    );
    if (!doc) return;
    const sameSource = (x: SourceRef, y: SourceRef) =>
      x.kind === y.kind && x.name === y.name && x.seedPhrase === y.seedPhrase && x.url === y.url;
    const newSources = args.sources.filter((s, i, all) =>
      !doc.sources.some((e) => sameSource(e, s)) && all.findIndex((o) => sameSource(o, s)) === i);
    const newEvidence = args.evidence.filter(
      (e) => !(doc.evidence ?? []).some((x) => x.kind === e.kind && x.source === e.source),
    );
    if (newSources.length === 0 && newEvidence.length === 0) return;
    await this.cols.topics.updateOne(
      { _id: args.id, siteId: this.siteId },
      {
        $set: { updatedAt: args.at },
        $push: {
          ...(newSources.length ? { sources: { $each: newSources } } : {}),
          ...(newEvidence.length ? { evidence: { $each: newEvidence } } : {}),
        },
      },
    );
  }

  async relabelTopic(args: { id: string; runId: string; sources: SourceRef[]; at: Date }): Promise<boolean> {
    const res = await this.cols.topics.updateOne(
      { _id: args.id, siteId: this.siteId, status: "label_failed" },
      {
        $set: { status: "candidate", researchRunId: args.runId, updatedAt: args.at },
        $push: {
          statusHistory: { from: "label_failed", to: "candidate", at: args.at, by: "system", note: "labelling retried" },
        },
      },
    );
    if (res.modifiedCount !== 1) return false;
    await this.addSources({ id: args.id, sources: args.sources, evidence: [], at: args.at });
    return true;
  }

  async recordScreenings(docs: ScreeningDoc[]): Promise<void> {
    if (docs.length === 0) return;
    await this.cols.screenings.bulkWrite(
      docs.map((d) => ({
        updateOne: { filter: { _id: d._id }, update: { $setOnInsert: d }, upsert: true },
      })),
      { ordered: false },
    );
  }

  /**
   * Janitor for the "candidates that never got shortlisted block their keyword forever" problem:
   * moves untouched `candidate` and `label_failed` topics older than the cutoff to `expired`,
   * which the registry then treats as revivable. Returns how many were expired.
   */
  async expireStaleCandidates(cutoff: Date, now: Date = new Date()): Promise<number> {
    const res = await this.cols.topics.updateMany(
      { siteId: this.siteId, status: { $in: ["candidate", "label_failed"] }, updatedAt: { $lt: cutoff } },
      [
        {
          $set: {
            statusHistory: {
              $concatArrays: [
                { $ifNull: ["$statusHistory", []] },
                [{ from: "$status", to: "expired", at: now, by: "system", note: "stale candidate" }],
              ],
            },
            status: "expired",
            updatedAt: now,
          },
        },
      ],
    );
    return res.modifiedCount;
  }
}
