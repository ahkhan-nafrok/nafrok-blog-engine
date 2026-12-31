import type { TopicPacket } from "@/schemas/topic-packet";
import type {
  ArticleDoc,
  ArticleFailure,
  ArticleRevisionDoc,
  ArticleStatus,
  DraftUnitDoc,
  LengthMode,
} from "@/schemas/writer/article";
import type { Outline } from "@/schemas/writer/outline";

/**
 * What Engine 2 needs from storage, as interfaces (the "ports" pattern, same as Engine 1).
 * Mongo implementations live in src/lib/db (articles.repo.ts, packet-source.ts); tests use the in-memory twins in
 * tests/helpers/memory-article-store.ts. Every state change is CONDITIONAL on the status the caller expects, so a
 * repeated click, a repeated event or a late step can never overwrite newer state.
 */

/** The few topic fields the writer needs. Not Engine 1's TopicDoc: Engine 2 does not depend on its shape. */
export type QueuedTopic = {
  packetVersion?: number | undefined;
  topicId: string;
  siteId: string;
  displayKeyword: string;
  /** The topic's current status. The writer proceeds only for "queued". */
  status: string;
  updatedAt: Date;
};

/** Read side of Engine 1's output, plus the ONE write Engine 2 may make to `topics` (queued -> written). */
export interface PacketSource {
  getTopic(topicId: string): Promise<QueuedTopic | null>;
  /** Topics with status "queued", newest change first. */
  listQueued(limit: number): Promise<QueuedTopic[]>;
  /** The packet with the highest packetVersion for the topic, or null. Not validated here: the engine validates. */
  getLatestPacket(topicId: string): Promise<TopicPacket | null>;
  /** The packet with exactly this packetVersion, or null. The editor re-checks an article against the brief it was written from. */
  getPacket(topicId: string, packetVersion: number): Promise<TopicPacket | null>;
  /** queued -> written, applied only while the topic is still queued. Appends one statusHistory entry by "system". */
  markWritten(a: { topicId: string; articleId: string; at: Date; note: string }): Promise<"applied" | "stale">;
}

export type NewArticle = {
  id: string;
  siteId: string;
  topicId: string;
  displayKeyword: string;
  packetVersion: number;
  insight?: string | undefined;
  lengthMode: LengthMode;
  now: Date;
};

export type RevisionSummary = {
  revision: number;
  source: ArticleRevisionDoc["source"];
  basedOn?: number | undefined;
  wordCount: number;
  checksPassed: boolean;
  failedChecks: string[];
  createdAt: Date;
};

export type ArticleListFilter = { statuses?: ArticleStatus[]; limit?: number };

export interface ArticleStore {
  /** Idempotent on (siteId, topicId): a repeated call returns the existing article with created=false. */
  createRequested(a: NewArticle): Promise<{ article: ArticleDoc; created: boolean }>;
  get(articleId: string): Promise<ArticleDoc | null>;
  getByTopic(topicId: string): Promise<ArticleDoc | null>;
  /** Newest change first. */
  list(filter?: ArticleListFilter): Promise<ArticleDoc[]>;

  /** requested -> writing. "stale" when the article is in any other status. */
  begin(articleId: string, at: Date): Promise<"applied" | "stale">;
  /** Stores the outline while the article is `writing`. Sets progress to 0 of N units. */
  saveOutline(articleId: string, outline: Outline, units: number, at: Date): Promise<"applied" | "stale">;
  /** Stores one drafted unit while `writing`. "exists" when that unit is already stored (a repeated step). */
  saveUnit(articleId: string, unit: DraftUnitDoc, total: number, at: Date): Promise<"applied" | "exists" | "stale">;
  /**
   * Inserts the revision (a repeated call finds it and is fine) and moves writing -> drafted|held, sets
   * currentRevision and clears draftUnits and progress. "stale" when the article is no longer `writing`.
   */
  finish(a: {
    articleId: string;
    revision: ArticleRevisionDoc;
    status: "drafted" | "held";
    at: Date;
    note: string;
  }): Promise<"applied" | "stale">;
  /** requested|writing -> failed with the reason. "stale" when the article is already finished or failed. */
  fail(articleId: string, failure: ArticleFailure): Promise<"applied" | "stale">;
  /** failed -> requested ("Try again"). Keeps outline and drafted units, so the retry resumes. */
  retry(articleId: string, at: Date): Promise<"applied" | "stale">;

  /**
   * Saves a human edit as a NEW revision and points the article at it. Conditional: applied only while the article is
   * `drafted` or `held` and `currentRevision` still equals `basedOn` (someone else saving first makes this "stale").
   * The revision row is written first; if the article update is then refused, the row this call wrote is removed again.
   */
  saveHumanRevision(a: {
    articleId: string;
    basedOn: number;
    revision: ArticleRevisionDoc;
    status: "drafted" | "held";
    at: Date;
    note: string;
  }): Promise<"applied" | "stale">;
  /** Newest first, without the article text. For the revision list on the preview page. */
  listRevisions(articleId: string, limit?: number): Promise<RevisionSummary[]>;

  getRevision(articleId: string, revision: number): Promise<ArticleRevisionDoc | null>;
  latestRevision(articleId: string): Promise<ArticleRevisionDoc | null>;
}

