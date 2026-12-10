import type { Collection, Db, IndexDescription } from "mongodb";
import type { SeoOverrideDoc, SeoPacketDoc, SeoSettingsDoc, SeoSlugDoc, SeoStateDoc } from "@/schemas/seo/store";

/** Collections and indexes Engine 3 owns. Kept apart from collections.ts and indexes.ts so those stay untouched. */
export const SEO_COLLECTION_NAMES = {
  packets: "seoPackets",
  states: "seoStates",
  overrides: "seoOverrides",
  slugs: "seoSlugs",
  settings: "seoSettings",
} as const;

export type SeoCollections = {
  packets: Collection<SeoPacketDoc>;
  states: Collection<SeoStateDoc>;
  overrides: Collection<SeoOverrideDoc>;
  slugs: Collection<SeoSlugDoc>;
  settings: Collection<SeoSettingsDoc>;
};

export function seoCollectionsFor(db: Db): SeoCollections {
  return {
    packets: db.collection(SEO_COLLECTION_NAMES.packets),
    states: db.collection(SEO_COLLECTION_NAMES.states),
    overrides: db.collection(SEO_COLLECTION_NAMES.overrides),
    slugs: db.collection(SEO_COLLECTION_NAMES.slugs),
    settings: db.collection(SEO_COLLECTION_NAMES.settings),
  };
}

/** `slugs` is also unique through its `_id` ("<siteId>:<slug>"). */
export const SEO_INDEXES: Record<Exclude<keyof typeof SEO_COLLECTION_NAMES, "settings">, IndexDescription[]> = {
  packets: [
    { key: { siteId: 1, articleId: 1, articleRevision: 1, seoRevision: 1 }, name: "uniq_article_rev_seo", unique: true },
    { key: { siteId: 1, createdAt: -1 }, name: "site_created" },
  ],
  states: [
    { key: { siteId: 1, articleId: 1 }, name: "uniq_site_article", unique: true },
    { key: { siteId: 1, status: 1, updatedAt: -1 }, name: "site_status_updated" },
  ],
  overrides: [{ key: { siteId: 1, articleId: 1, field: 1 }, name: "uniq_article_field", unique: true }],
  slugs: [
    { key: { siteId: 1, articleId: 1 }, name: "uniq_active_slug_per_article", unique: true, partialFilterExpression: { active: true } },
  ],
};

export const seoSettingsId = (siteId: string) => `seo-settings:${siteId}`;

/** Idempotent. Creates Engine 3's indexes and its settings document, PAUSED until you switch it on. */
export async function ensureSeoDatabase(db: Db, siteId: string, now: Date = new Date()): Promise<{ indexes: Record<string, string[]>; paused: boolean }> {
  const indexes: Record<string, string[]> = {};
  for (const [key, specs] of Object.entries(SEO_INDEXES)) {
    const name = SEO_COLLECTION_NAMES[key as keyof typeof SEO_INDEXES];
    indexes[name] = await db.collection(name).createIndexes(specs);
  }
  const col = seoCollectionsFor(db).settings;
  const _id = seoSettingsId(siteId);
  await col.updateOne({ _id }, { $setOnInsert: { _id, siteId, paused: true, updatedAt: now, updatedBy: "seo:db-init" } }, { upsert: true });
  const doc = await col.findOne({ _id });
  return { indexes, paused: doc?.paused ?? true };
}
