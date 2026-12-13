import { notConnectedDrafter, standinDrafter } from "@/engines/seo/draft/standin";
import type { SeoDrafter } from "@/engines/seo/ports";
import type { SeoDepsFactory } from "@/engines/seo/run";
import { loadSeoConfig } from "@/lib/config/engine-3";
import { getDb } from "@/lib/db/client";
import { MongoSeoSlugStore } from "@/lib/db/seo-slugs";
import { MongoSeoSource } from "@/lib/db/seo-source";
import { MongoSeoOverrideStore, MongoSeoPacketStore, MongoSeoSettingsStore, MongoSeoStateStore } from "@/lib/db/seo-store";
import { createSeoModel } from "@/lib/seo-model";
import { randomUUID } from "node:crypto";

/**
 * Which drafter production uses. Only the exact value SEO_DRAFTER=standin turns on the stand-in (a free, model-less test
 * drafter whose packets are labelled "standin"); "model" (built in makeSeoDeps) connects the real Luna/Terra drafter; anything else, or nothing, keeps Engine 3 inert.
 */
export function pickDrafter(value: string | undefined): SeoDrafter {
  return value === "standin" ? standinDrafter : notConnectedDrafter;
}

/**
 * Engine 3's wiring: the one place real stores meet the pipeline. Built fresh for every step.
 * The drafter is "not connected" until phase E3-4 (or SEO_DRAFTER=standin for testing), so the pipeline does nothing (and writes nothing) otherwise.
 * The budget reads 0 for the same reason: no model call exists to spend anything. E3-4 replaces both.
 */
export const makeSeoDeps: SeoDepsFactory = async () => {
  const config = loadSeoConfig();
  const db = await getDb();
  const now = () => new Date();
  // SEO_DRAFTER=model is the only value that spends money; it needs the Azure env the other engines already use.
  const live = process.env.SEO_DRAFTER === "model" ? await createSeoModel(config, now) : undefined;
  return {
    source: new MongoSeoSource(db, config.site.siteId),
    slugs: new MongoSeoSlugStore(db),
    states: new MongoSeoStateStore(db),
    packets: new MongoSeoPacketStore(db),
    overrides: new MongoSeoOverrideStore(db),
    settings: new MongoSeoSettingsStore(db),
    budget: live?.budget ?? { monthToDateUsd: async () => 0 },
    drafter: live?.drafter ?? pickDrafter(process.env.SEO_DRAFTER),
    config,
    now,
    newId: () => randomUUID(),
  };
};
