import type { WriterDepsFactory } from "@/engines/writer/run";
import { getDb } from "@/lib/db/client";
import { collectionsFor } from "@/lib/db/collections";
import { MongoArticleStore } from "@/lib/db/articles.repo";
import { MongoPacketSource } from "@/lib/db/packet-source";
import { azureEnvSchema, readEnv } from "@/lib/env";
import { createWriterModelClient } from "@/lib/writer-model";

/**
 * Wiring for the article writer (Inngest function and any local runner). Called at the start of EVERY step, so the
 * monthly spend cap is re-read from the database each time and nothing is kept between steps.
 * Engine 2 only: its own limits, pricing and budget come from createWriterModelClient (config/engine-2), never Engine 1's.
 */
export const makeWriterDeps: WriterDepsFactory = async () => {
  const { client, config, usage } = await createWriterModelClient();
  const siteId = config.site.siteId;
  const cols = collectionsFor(await getDb());
  return {
    config,
    client,
    usage,
    store: new MongoArticleStore(cols, siteId),
    source: new MongoPacketSource(cols, siteId),
    models: [readEnv(azureEnvSchema).MODEL_WRITER],
    now: () => new Date(),
  };
};
