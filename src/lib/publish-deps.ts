import { loadPubConfig } from "@/lib/config/engine-4";
import type { PublishDepsFactory } from "@/engines/publish/deps";
import { getDb } from "./db/client";
import { MongoPubImageStore, MongoPubPostStore, MongoPubSettingsStore, MongoPubSnapshotStore, MongoPubStateStore } from "./db/pub-store";
import { MongoSlugFreezer } from "./db/pub-slug-freeze";
import { MongoPublishSource } from "./db/pub-source";
import { HttpLinkChecker } from "./link-checker";

/**
 * Engine 4's wiring: the one place real stores meet the engine. Built fresh for every step.
 * Cloudinary's cloud name is public (it is in every image address), so it is read here; the key and secret are read
 * only by the upload route and the check script.
 */
export const makePublishDeps: PublishDepsFactory = async () => {
  const config = loadPubConfig();
  const db = await getDb();
  const keep = config.limits.history.keep;
  return {
    source: new MongoPublishSource(db, config.site.siteId),
    states: new MongoPubStateStore(db, keep),
    images: new MongoPubImageStore(db),
    snapshots: new MongoPubSnapshotStore(db),
    posts: new MongoPubPostStore(db),
    settings: new MongoPubSettingsStore(db),
    slugFreezer: new MongoSlugFreezer(db),
    links: new HttpLinkChecker(new URL(config.site.baseUrl).host, config.limits.linkCheck),
    config,
    cloudName: process.env.CLOUDINARY_CLOUD_NAME?.trim() ?? "",
    now: () => new Date(),
  };
};
