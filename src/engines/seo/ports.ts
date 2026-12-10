/**
 * Engine 3's read side of Engine 1 and Engine 2 data. There is deliberately NO write method here: Engine 3 never
 * changes an article, a revision, a topic or a packet. Values are returned unparsed; contract.ts validates them.
 */
export interface SeoSource {
  getArticle(articleId: string): Promise<unknown>;
  getRevision(articleId: string, revision: number): Promise<unknown>;
  /** The packet with exactly this version: the brief the article was written from, never "latest". */
  getPacket(topicId: string, packetVersion: number): Promise<unknown>;
  /** Drafted articles, newest change first. Used by the sweeper (E3-3) and the analyse script. */
  listDrafted(limit: number): Promise<Array<{ articleId: string; currentRevision: number }>>;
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
