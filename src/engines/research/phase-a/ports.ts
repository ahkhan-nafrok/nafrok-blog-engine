import type { Evidence, ResearchRunDoc, TopicDoc } from "@/schemas";
import type { Engine1Config } from "@/schemas/config";
import type { ModelClient } from "@/lib/ai/types";
import type { SpendMeter } from "@/lib/spend/meter";
import type { UsageStore } from "@/lib/spend/types";
import type { FeedReader } from "@/tools/feeds/types";
import type { RegistryStore } from "@/tools/registry/types";
import type { SerpGateway } from "@/tools/serp/gateway";
import type { SitemapReader } from "@/tools/sitemap/types";
import type { LabelUpdate } from "../labelling/label";

export type RunPatch = Partial<
  Pick<
    ResearchRunDoc,
    "discovery" | "suggestions" | "status" | "endedAt" | "counts" | "serpCallsUsed" | "serpCallsByTier" | "modelCalls" | "inputTokens" | "outputTokens" | "estimatedCostUsd"
  >
>;

/** Everything Phase A stores. Mongo implementation: src/lib/db/research.repo.ts. */
export interface ResearchStore extends RegistryStore {
  /** Idempotent on (siteId, runKey): a repeated call returns the existing run with created=false. */
  startRun(a: {
    siteId: string;
    runKey: string;
    trigger: ResearchRunDoc["trigger"];
    configVersions: Record<string, number>;
    now: Date;
    id: string;
  }): Promise<{ run: ResearchRunDoc; created: boolean }>;
  getRunByKey(runKey: string): Promise<ResearchRunDoc | null>;
  getRun(runId: string): Promise<ResearchRunDoc | null>;
  patchRun(runId: string, patch: RunPatch): Promise<void>;
  addRunError(runId: string, e: { step: string; message: string; at: Date }): Promise<void>;
  /** Janitor: untouched candidates older than the cutoff become `expired` (revivable). */
  expireStaleCandidates(cutoff: Date, now?: Date): Promise<number>;
  topicsForRun(runId: string): Promise<TopicDoc[]>;
  saveLabels(items: LabelUpdate[], allowTermMatch: Record<string, boolean>, at: Date): Promise<void>;
  markLabelFailed(topicIds: string[], at: Date, note: string): Promise<void>;
  saveEvidence(topicId: string, evidence: Evidence[], competitionProxy: TopicDoc["competitionProxy"], at: Date): Promise<void>;
  saveScores(items: Array<{ id: string; score: number; breakdown: TopicDoc["scoreBreakdown"]; reasons: string[] }>, at: Date): Promise<void>;
  /** Sets exactly these topics (of this run) to `shortlisted`; any other shortlisted topic of the run goes back to `candidate`. */
  applyShortlist(runId: string, topicIds: string[], at: Date): Promise<void>;
  /** Counts derived from stored rows, so they are the same however often a step was retried. */
  runCounts(runId: string): Promise<Record<string, number>>;
}

export type SerpUsageReader = {
  creditsByTier(runId: string): Promise<Record<string, number>>;
  creditsUsed(f: { runId?: string }): Promise<number>;
};

export type PhaseADeps = {
  config: Engine1Config;
  store: ResearchStore;
  serp: SerpGateway;
  serpUsage: SerpUsageReader;
  model: ModelClient;
  spend: SpendMeter;
  usage: Pick<UsageStore, "runUsage">;
  isPaused: () => Promise<boolean>;
  /** Optional: only needed when competitors.json or feeds.json list sources. */
  readers?: { sitemap: SitemapReader; feeds: FeedReader };
  now: () => Date;
};

/** Built fresh inside every step, so caps and the pause switch are re-read from the database each time. */
export type DepsFactory = () => Promise<PhaseADeps>;

/**
 * The only thing the pipeline needs from a workflow engine. Inngest passes step.run and step.sleep;
 * the local runner calls the function directly. Step results must be plain JSON (no Dates).
 */
export type StepApi = {
  run<T>(name: string, fn: () => Promise<T>): Promise<T>;
  sleep(name: string, ms: number): Promise<void>;
};
