import type { Collection, Db, IndexDescription } from "mongodb";
import { pubSettingsId } from "@/schemas/publish/store";
import type { PubImageDoc, PubPostDoc, PubSettingsDoc, PubSnapshotDoc, PubStateDoc } from "@/schemas/publish/store";

/** Collections and indexes Engine 4 owns. Kept apart from collections.ts and indexes.ts so those stay untouched. */
export const PUB_COLLECTION_NAMES = {
  states: "pubStates",
  images: "pubImages",
  snapshots: "pubSnapshots",
  posts: "pubPosts",
  settings: "pubSettings",
} as const;

export type PubCollections = {
  states: Collection<PubStateDoc>;
  images: Collection<PubImageDoc>;
  snapshots: Collection<PubSnapshotDoc>;
  posts: Collection<PubPostDoc>;
  settings: Collection<PubSettingsDoc>;
};

export function pubCollectionsFor(db: Pick<Db, "collection">): PubCollections {
  return {
    states: db.collection(PUB_COLLECTION_NAMES.states),
    images: db.collection(PUB_COLLECTION_NAMES.images),
    snapshots: db.collection(PUB_COLLECTION_NAMES.snapshots),
    posts: db.collection(PUB_COLLECTION_NAMES.posts),
    settings: db.collection(PUB_COLLECTION_NAMES.settings),
  };
}

/** `posts` and `states` are also unique through their `_id` ("<siteId>:<slug>", "<siteId>:<articleId>"). */
export const PUB_INDEXES: Record<Exclude<keyof typeof PUB_COLLECTION_NAMES, "settings">, IndexDescription[]> = {
  states: [
    { key: { siteId: 1, articleId: 1 }, name: "uniq_site_article", unique: true },
    { key: { siteId: 1, status: 1, publishAt: 1 }, name: "site_status_publishat" },
    { key: { siteId: 1, status: 1, updatedAt: 1 }, name: "site_status_updated" },
  ],
  images: [{ key: { siteId: 1, articleId: 1, createdAt: -1 }, name: "site_article_created" }],
  snapshots: [{ key: { siteId: 1, articleId: 1, version: 1 }, name: "uniq_article_version", unique: true }],
  posts: [
    { key: { siteId: 1, articleId: 1 }, name: "uniq_post_per_article", unique: true },
    { key: { siteId: 1, state: 1, publishedAt: -1, slug: -1 }, name: "site_state_published" },
  ],
};

/** Idempotent. Creates Engine 4's indexes and its settings document, PAUSED until you switch it on. */
export async function ensurePubDatabase(db: Db, siteId: string, now: Date = new Date()): Promise<{ indexes: Record<string, string[]>; paused: boolean }> {
  const indexes: Record<string, string[]> = {};
  for (const [key, specs] of Object.entries(PUB_INDEXES)) {
    const name = PUB_COLLECTION_NAMES[key as keyof typeof PUB_INDEXES];
    indexes[name] = await db.collection(name).createIndexes(specs);
  }
  const col = pubCollectionsFor(db).settings;
  const _id = pubSettingsId(siteId);
  await col.updateOne({ _id }, { $setOnInsert: { _id, siteId, paused: true, updatedAt: now, updatedBy: "pub:db-init" } }, { upsert: true });
  const doc = await col.findOne({ _id });
  return { indexes, paused: doc?.paused ?? true };
}
