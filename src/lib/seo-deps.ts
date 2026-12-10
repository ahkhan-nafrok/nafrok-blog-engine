import { notConnectedDrafter } from "@/engines/seo/draft/standin";
import type { SeoDepsFactory } from "@/engines/seo/run";
import { loadSeoConfig } from "@/lib/config/engine-3";
import { getDb } from "@/lib/db/client";
import { MongoSeoSlugStore } from "@/lib/db/seo-slugs";
import { MongoSeoSource } from "@/lib/db/seo-source";
import { MongoSeoOverrideStore, MongoSeoPacketStore, MongoSeoSettingsStore, MongoSeoStateStore } from "@/lib/db/seo-store";
import { randomUUID } from "node:crypto";

/**
 * Engine 3's wiring: the one place real stores meet the pipeline. Built fresh for every step.
 * The drafter is "not connected" until phase E3-4, so the pipeline does nothing (and writes nothing) in production yet.
 * The budget reads 0 for the same reason: no model call exists to spend anything. E3-4 replaces both.
 */
export const makeSeoDeps: SeoDepsFactory = async () => {
  const config = loadSeoConfig();
  const db = await getDb();
  return {
    source: new MongoSeoSource(db, config.site.siteId),
    slugs: new MongoSeoSlugStore(db),
    states: new MongoSeoStateStore(db),
    packets: new MongoSeoPacketStore(db),
    overrides: new MongoSeoOverrideStore(db),
    settings: new MongoSeoSettingsStore(db),
    budget: { monthToDateUsd: async () => 0 },
    drafter: notConnectedDrafter,
    config,
    now: () => new Date(),
    newId: () => randomUUID(),
  };
};
