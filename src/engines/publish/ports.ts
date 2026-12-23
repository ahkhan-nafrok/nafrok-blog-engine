import type { Acknowledgement, Approval, PubImageDoc, PubLive, PubPostDoc, PubSnapshotDoc, PubStateDoc } from "@/schemas/publish/store";

/**
 * Engine 4's read side of Engine 2 and Engine 3 data. There is deliberately NO write method here: Engine 4 never
 * changes an article, a revision or an SEO packet. Values are returned unparsed; contract.ts validates them.
 */
export interface PublishSource {
  getArticle(articleId: string): Promise<unknown>;
  getRevision(articleId: string, revision: number): Promise<unknown>;
  getSeoState(articleId: string): Promise<unknown>;
  getPacket(packetId: string): Promise<unknown>;
  /** Drafted articles, newest change first, for the Publish list. */
  listDrafted(limit: number): Promise<Array<{ articleId: string; currentRevision: number; title?: string }>>;
}

export type HistoryNote = { event: string; by: string; note?: string };

/** Engine 4's workflow pointer, one per article. Every change is conditional on what was just read. */
export interface PubStateStore {
  get(siteId: string, articleId: string): Promise<PubStateDoc | null>;
  getMany(siteId: string, articleIds: string[]): Promise<PubStateDoc[]>;
  /** Creates the row on first use (status draft). Safe to call repeatedly. */
  ensure(siteId: string, articleId: string, now: Date): Promise<PubStateDoc>;
  /** New image: points the article at it, clears the alt confirmation, any approval and any schedule. False while a publish run holds the article. */
  setImage(a: { siteId: string; articleId: string; imageId: string; alt: string; now: Date; by: string }): Promise<boolean>;
  /** Alt text edit or confirmation. A change of text cancels any approval. False while publishing or without an image. */
  setAlt(a: { siteId: string; articleId: string; text: string; confirmed: boolean; now: Date; by: string }): Promise<boolean>;
  /** draft/held/approved → approved. False when the status or the image changed meanwhile. */
  approve(a: { siteId: string; articleId: string; approval: Approval; now: Date }): Promise<boolean>;
  /** approved/scheduled/held → draft, approval and schedule removed. */
  withdraw(a: { siteId: string; articleId: string; now: Date; by: string; note?: string }): Promise<boolean>;
  /** approved/scheduled → scheduled. */
  schedule(a: { siteId: string; articleId: string; publishAt: Date; now: Date; by: string }): Promise<boolean>;
  /** scheduled → approved. */
  cancelSchedule(a: { siteId: string; articleId: string; now: Date; by: string }): Promise<boolean>;
  /**
   * Takes the article for one publish run. "now" accepts approved or scheduled; "scheduled" needs scheduled and due.
   * A run that died (lease over) is taken over; after `maxCrashes` takeovers the article becomes held (crashed) and "skip" is returned.
   */
  claim(a: { siteId: string; articleId: string; runId: string; mode: "now" | "scheduled"; now: Date; leaseMs: number; maxCrashes: number }): Promise<"claimed" | "busy" | "skip">;
  touch(siteId: string, articleId: string, runId: string, now: Date): Promise<boolean>;
  finishLive(a: { siteId: string; articleId: string; runId: string; live: PubLive; now: Date }): Promise<"applied" | "stale">;
  finishHeld(a: { siteId: string; articleId: string; runId: string; failure: { kind: string; reason: string }; now: Date }): Promise<"applied" | "stale">;
  /** Records a take-down: live.state → unpublished. False when the post is not live or a run holds it. */
  markUnpublished(a: { siteId: string; articleId: string; now: Date; by: string }): Promise<boolean>;
  /** Scheduled posts whose time has come, oldest first. */
  listDue(siteId: string, now: Date, limit: number): Promise<PubStateDoc[]>;
  /** Publishing rows nobody has touched since `before` (a run died). */
  listStalePublishing(siteId: string, before: Date, limit: number): Promise<PubStateDoc[]>;
  listByStatus(siteId: string, status: PubStateDoc["status"], limit: number): Promise<PubStateDoc[]>;
}

export interface PubImageStore {
  insert(doc: PubImageDoc): Promise<void>;
  get(siteId: string, imageId: string): Promise<PubImageDoc | null>;
}

export interface PubSnapshotStore {
  /** "duplicate" when the deterministic id already exists (a repeated or resumed run). */
  insert(doc: PubSnapshotDoc): Promise<"inserted" | "duplicate">;
  get(siteId: string, id: string): Promise<PubSnapshotDoc | null>;
  listForArticle(siteId: string, articleId: string, limit: number): Promise<PubSnapshotDoc[]>;
}

export interface PubPostStore {
  getBySlug(siteId: string, slug: string): Promise<PubPostDoc | null>;
  getByArticle(siteId: string, articleId: string): Promise<PubPostDoc | null>;
  /** Makes the post live under its slug. "slug_taken" when another article owns the slug (the database enforces it). */
  upsertLive(doc: PubPostDoc): Promise<"ok" | "slug_taken">;
  /** live → gone. False when it was not live. */
  setGone(siteId: string, articleId: string, now: Date): Promise<boolean>;
  /** Live posts, newest first. `cursor` is the previous page's last `publishedAt|slug`. */
  listLive(siteId: string, limit: number, cursor: { publishedAt: Date; slug: string } | null): Promise<PubPostDoc[]>;
  /** Every live post, for the sitemap. */
  listAllLive(siteId: string, cap: number): Promise<PubPostDoc[]>;
}

export interface PubSettingsStore {
  isPaused(siteId: string): Promise<boolean>;
  setPaused(siteId: string, paused: boolean, by: string, now: Date): Promise<void>;
}

/** The one narrow write Engine 4 makes outside its own collections (blueprint section 3.2). Never throws; false = nothing frozen. */
export interface SlugFreezer {
  freeze(siteId: string, articleId: string, slug: string): Promise<boolean>;
}

export type LinkResult = { url: string; ok: boolean; reason?: string };
/** Checks that same-host pages answer normally. Injectable so tests never touch the network. */
export interface LinkChecker {
  check(urls: string[]): Promise<LinkResult[]>;
}

export type { Acknowledgement };
