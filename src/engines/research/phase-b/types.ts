import type { ModelClient } from "@/lib/ai/types";
import type { BriefState, TopicDoc, TopicPacket } from "@/schemas";
import type { Engine1Config } from "@/schemas/config";
import type { HeadingReader } from "@/tools/headings/types";
import type { RegistryTopic } from "@/tools/registry/types";
import type { SerpGateway } from "@/tools/serp/gateway";

/** Everything Phase B stores. Mongo implementation: src/lib/db/brief.repo.ts. */
export interface BriefStore {
  getTopic(topicId: string): Promise<TopicDoc | null>;
  /** The registry, for the Q9 re-check. */
  loadExisting(): Promise<RegistryTopic[]>;
  /** 0 when the topic has no packet yet. */
  latestPacketVersion(topicId: string): Promise<number>;
  /** "exists" when (topicId, packetVersion) is already stored. Never assume the existing payload is identical. */
  insertPacket(packet: TopicPacket): Promise<"inserted" | "exists">;
  /** approved -> brief_ready, applied only while the topic is still `approved`. Appends one statusHistory entry. */
  markBriefReady(a: { expectedUpdatedAt?: number | undefined; topicId: string; packetVersion: number; at: Date; note: string }): Promise<"applied" | "stale">;
  /** Records the outcome of a failed attempt. Applied only while the topic is still `approved`; never changes `status`. */
  recordBriefState(topicId: string, state: BriefState, expectedUpdatedAt?: number): Promise<void>;
}

export type BriefDeps = {
  config: Engine1Config;
  store: BriefStore;
  serp: Pick<SerpGateway, "search">;
  model: ModelClient;
  headings: HeadingReader;
  isPaused: () => Promise<boolean>;
  now: () => Date;
};

/** Built fresh inside every step, so the pause switch, the caps and the spend limit are re-read each time. */
export type BriefDepsFactory = () => Promise<BriefDeps>;

export type BriefParams = { topicId: string; expectedUpdatedAt?: number | undefined };

export type BriefResult =
  | { outcome: "skipped"; reason: "paused" | "not_found" | "not_approved"; status?: string }
  | { outcome: "ready"; packetVersion: number; flags: string[]; notes: string[] }
  | { outcome: "gate_failed"; failures: string[] }
  | { outcome: "stopped"; reason: "serp_budget" | "spend_cap" | "rate_limited" }
  | { outcome: "failed"; reason: string };
