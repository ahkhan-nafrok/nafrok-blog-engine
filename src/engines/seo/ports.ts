/**
 * Engine 3's read side of Engine 1 and Engine 2 data. There is deliberately NO write method here: Engine 3 never
 * changes an article, a revision, a topic or a packet. Values are returned unparsed; contract.ts validates them.
 */
export interface SeoSource {
  getArticle(articleId: string): Promise<unknown>;
  getRevision(articleId: string, revision: number): Promise<unknown>;
  /** The packet with exactly this version: the brief the article was written from, never "latest". */
  getPacket(topicId: string, packetVersion: number): Promise<unknown>;
  /** Drafted articles, newest change first. Used by the SEO screen and the scripts. */
  listDrafted(limit: number): Promise<Array<{ articleId: string; currentRevision: number }>>;
  /** Every drafted article, in id order, one page at a time (`after` = last id of the previous page). Used by the sweeper. */
  listDraftedPage(after: string | null, limit: number): Promise<Array<{ articleId: string; currentRevision: number }>>;
}

import type { SeoSlugDoc } from "@/schemas/seo/store";

/**
 * Engine 3's own slug ledger (collection seoSlugs, one row per "<siteId>:<slug>"). Nothing here touches articles.
 * `remove` must only delete a row that is reserved and inactive.
 */
export interface SeoSlugStore {
  get(siteId: string, slug: string): Promise<SeoSlugDoc | null>;
  getActive(siteId: string, articleId: string): Promise<SeoSlugDoc | null>;
  /** Every row of one article: active, reserved leftovers and frozen history. */
  listForArticle(siteId: string, articleId: string): Promise<SeoSlugDoc[]>;
  /** "duplicate" when the slug row already exists (the database enforces it). */
  insert(doc: SeoSlugDoc): Promise<"inserted" | "duplicate">;
  /** False when the row does not exist or the database refused the change (another active slug for this article). */
  setActive(siteId: string, slug: string, active: boolean): Promise<boolean>;
  remove(siteId: string, slug: string): Promise<void>;
}

import type { SeoConfig } from "@/lib/config/engine-3";
import type { SeoOverrideDoc, SeoPacketDoc, SeoStateDoc } from "@/schemas/seo/store";
import type { Failure } from "./assemble/checks";
import type { DraftMeta } from "./assemble/assemble";
import type { SeoAnalysis } from "./analyse/analyse";
import type { SeoInput } from "./contract";

export type ClaimMode = "auto" | "manual";
/** "skip" also covers a run that died too many times: the store moves its state to failed (crashed). */
export type ClaimResult = "claimed" | "skip" | "busy";

/** The per-article state pointer. Every change is conditional, so a repeated event or a late step changes nothing. */
export interface SeoStateStore {
  get(siteId: string, articleId: string): Promise<SeoStateDoc | null>;
  getMany(siteId: string, articleIds: string[]): Promise<SeoStateDoc[]>;
  /** See `claimDecision` in state.ts for the rules. Re-entrant for the same runId. */
  claim(a: { siteId: string; articleId: string; articleRevision: number; runId: string; mode: ClaimMode; now: Date; salted?: boolean }): Promise<ClaimResult>;
  /** Keeps a long run from being mistaken for a stuck one. */
  /** False when this run no longer holds the claim (it was taken over): the caller must stop before spending anything. */
  touch(siteId: string, articleId: string, runId: string, now: Date): Promise<boolean>;
  /** "stale" when this run no longer holds the claim. */
  finish(a: { siteId: string; articleId: string; runId: string; articleRevision: number; now: Date; status: "ready" | "held" | "failed"; packetId?: string; failure?: { kind: string; reason: string }; note?: string }): Promise<"applied" | "stale">;
}

export interface SeoPacketStore {
  findByHash(siteId: string, articleId: string, articleRevision: number, inputHash: string): Promise<SeoPacketDoc | null>;
  nextSeoRevision(siteId: string, articleId: string, articleRevision: number): Promise<number>;
  insert(doc: SeoPacketDoc): Promise<"inserted" | "duplicate">;
  /** The newest packet (highest seoRevision) for one article revision. */
  findLatest(siteId: string, articleId: string, articleRevision: number): Promise<SeoPacketDoc | null>;
  /** The newest packet written by the MODEL (source engine3) for one article revision: the source of the generated values. */
  findLatestModel(siteId: string, articleId: string, articleRevision: number): Promise<SeoPacketDoc | null>;
  get(siteId: string, packetId: string): Promise<SeoPacketDoc | null>;
  /** Newest first, across all revisions of the article. */
  listForArticle(siteId: string, articleId: string, limit: number): Promise<SeoPacketDoc[]>;
}

export interface SeoOverrideStore {
  list(siteId: string, articleId: string): Promise<SeoOverrideDoc[]>;
  /** One row per (article, field); saving the same field again replaces it. */
  set(doc: SeoOverrideDoc): Promise<void>;
  remove(siteId: string, articleId: string, field: SeoOverrideDoc["field"]): Promise<void>;
}

export interface SeoSettingsStore {
  isPaused(siteId: string): Promise<boolean>;
  setPaused(siteId: string, paused: boolean, by: string, now: Date): Promise<void>;
}

export interface SeoBudget {
  /** Engine 3's own spend this month (rows with stage e3_seo in the shared usage log). */
  monthToDateUsd(): Promise<number>;
}

export type DraftRequest = {
  input: SeoInput;
  analysis: SeoAnalysis;
  config: SeoConfig;
  tier: "primary" | "escalation";
  attempt: number;
  /** What the last attempt got wrong, so the model can fix it. Empty on the first attempt. */
  problems: Failure[];
  runId: string;
};

/**
 * The only place a model is reached. Returns the model's raw answer (validated by Engine 3, never trusted) and what it cost.
 * Throws SeoKnownFailure for a known problem (cap, rate limit, bad output); any other throw is retried by Inngest.
 */
export interface SeoDrafter {
  /** Written into the input hash: a different drafter or prompt version is a different input. */
  readonly id: string;
  /** False until a real model is connected (phase E3-4): the pipeline then does nothing and touches no state. */
  readonly ready: boolean;
  draft(req: DraftRequest): Promise<{ draft: unknown; meta: DraftMeta }>;
  /** Optional: what this whole run really spent (from the usage log), so a packet records failed attempts too. */
  runUsage?(runId: string): Promise<{ calls: number; costUsd: number; inputTokens?: number; outputTokens?: number }>;
}
