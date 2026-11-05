import type { RegistryResult, ScreeningDoc, SourceRef, TopicDoc, TopicType } from "@/schemas";
import type { ExistingTopic } from "./check";

/** One candidate as collected in step A2 (before normalization and dedupe). */
export type RawCandidate = {
  keyword: string;
  type: TopicType;
  source: SourceRef;
  clusterKey?: string;
};

/** What the registry needs to know about a stored topic. `researchRunId` and `verdict` make resume safe. */
export type RegistryTopic = ExistingTopic & {
  researchRunId: string;
  verdict?: RegistryResult | undefined;
};

/** Storage port for the Topic Registry. Mongo implementation: src/lib/db/topics.repo.ts. */
export interface RegistryStore {
  loadExisting(): Promise<RegistryTopic[]>;
  /** "exists" when the unique (siteId, normKey) or slug index rejects the insert (a concurrent or repeated write). */
  insertTopic(doc: TopicDoc): Promise<"inserted" | "exists">;
  /** Moves a rejected, deferred or expired topic back to `candidate`. false when its status changed meanwhile. */
  reviveTopic(args: {
    id: string;
    runId: string;
    sources: SourceRef[];
    verdict: RegistryResult;
    at: Date;
  }): Promise<boolean>;
  /** Idempotent: a screening with the same _id is never overwritten. */
  recordScreenings(docs: ScreeningDoc[]): Promise<void>;
}
