import type { Db, IndexDescription } from "mongodb";
import { COLLECTION_NAMES } from "./collections";

/**
 * Single source of truth for indexes. `npm run db:init` applies them (idempotent).
 * Uniqueness lives in the database, not in application checks, so a repeated event
 * can never create a duplicate topic or run.
 */
export const INDEXES: Record<
  Exclude<keyof typeof COLLECTION_NAMES, "config">,
  IndexDescription[]
> = {
  topics: [
    { key: { siteId: 1, normKey: 1 }, name: "uniq_site_normKey", unique: true },
    {
      key: { siteId: 1, slug: 1 },
      name: "uniq_site_slug",
      unique: true,
      partialFilterExpression: { slug: { $type: "string" } },
    },
    { key: { siteId: 1, status: 1, updatedAt: -1 }, name: "site_status_updated" },
    { key: { siteId: 1, clusterKey: 1, intent: 1 }, name: "site_cluster_intent" },
    { key: { researchRunId: 1 }, name: "by_run" },
    {
      key: { expiresAt: 1 },
      name: "by_expiry",
      partialFilterExpression: { expiresAt: { $type: "date" } },
    },
  ],
  screenings: [
    { key: { siteId: 1, normKey: 1, createdAt: -1 }, name: "site_normKey_created" },
    { key: { runId: 1 }, name: "by_run" },
  ],
  researchRuns: [
    { key: { siteId: 1, runKey: 1 }, name: "uniq_site_runKey", unique: true },
    { key: { siteId: 1, startedAt: -1 }, name: "site_started" },
  ],
  topicPackets: [
    { key: { topicId: 1, packetVersion: -1 }, name: "uniq_topic_version", unique: true },
    { key: { siteId: 1, createdAt: -1 }, name: "site_created" },
  ],
  topicReviews: [
    // One judgement per topic per reviewer (the _id already encodes this; the index is a second guard).
    { key: { siteId: 1, topicId: 1, reviewer: 1 }, name: "uniq_site_topic_reviewer", unique: true },
    { key: { siteId: 1, runId: 1, stratum: 1 }, name: "site_run_stratum" },
  ],
  usageLogs: [
    { key: { siteId: 1, createdAt: -1 }, name: "site_created" },
    { key: { runId: 1 }, name: "by_run", partialFilterExpression: { runId: { $type: "string" } } },
    {
      key: { topicId: 1 },
      name: "by_topic",
      partialFilterExpression: { topicId: { $type: "string" } },
    },
  ],
  serpCache: [
    // TTL: MongoDB deletes each entry at its own expiresAt (checked about once a minute).
    { key: { expiresAt: 1 }, name: "ttl_expires", expireAfterSeconds: 0 },
  ],
  searchLogs: [
    { key: { siteId: 1, startedAt: -1 }, name: "site_started" },
    { key: { runId: 1, startedAt: -1 }, name: "by_run_started" },
    // Keep 180 days of attempts (monthly cap needs about 31). Single-field TTL index on startedAt.
    { key: { startedAt: 1 }, name: "ttl_started", expireAfterSeconds: 15_552_000 },
  ],
  authAttempts: [
    // Wrong-password attempts only (see schemas/auth.ts). The lockout window is 15 minutes; rows are kept for 1 hour.
    { key: { siteId: 1, key: 1, at: -1 }, name: "site_key_at" },
    { key: { at: 1 }, name: "ttl_at", expireAfterSeconds: 3600 },
  ],
  // Engine 2 (writer). One article per topic in v1; one row per revision number.
  articles: [
    { key: { siteId: 1, topicId: 1 }, name: "uniq_site_topic", unique: true },
    { key: { siteId: 1, status: 1, updatedAt: -1 }, name: "site_status_updated" },
  ],
  articleRevisions: [
    { key: { articleId: 1, revision: -1 }, name: "uniq_article_revision", unique: true },
    { key: { siteId: 1, createdAt: -1 }, name: "site_created" },
  ],
};

export async function ensureIndexes(db: Db): Promise<Record<string, string[]>> {
  const created: Record<string, string[]> = {};
  for (const [collection, specs] of Object.entries(INDEXES)) {
    created[collection] = await db.collection(collection).createIndexes(specs);
  }
  return created;
}


