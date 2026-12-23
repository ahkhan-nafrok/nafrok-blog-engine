import type { PubConfig } from "@/lib/config/engine-4";
import type { LinkChecker, PubImageStore, PubPostStore, PubSettingsStore, PubSnapshotStore, PubStateStore, PublishSource, SlugFreezer } from "./ports";

export type PublishDeps = {
  source: PublishSource;
  states: PubStateStore;
  images: PubImageStore;
  snapshots: PubSnapshotStore;
  posts: PubPostStore;
  settings: PubSettingsStore;
  slugFreezer: SlugFreezer;
  links: LinkChecker;
  config: PubConfig;
  /** Public Cloudinary cloud name (not a secret); part of every image address. */
  cloudName: string;
  now: () => Date;
};
export type PublishDepsFactory = () => Promise<PublishDeps>;
export type PublishStepApi = { run<T>(name: string, fn: () => Promise<T>): Promise<T> };
