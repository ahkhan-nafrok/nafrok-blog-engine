import { MongoClient, type Db } from "mongodb";
import { mongoEnvSchema, readEnv } from "@/lib/env";

/**
 * One cached client per process (survives hot reload and warm serverless invocations).
 * maxPoolSize is small on purpose: Atlas free clusters have a low connection limit and
 * every serverless instance opens its own pool.
 */
const g = globalThis as unknown as { __nafrokMongo?: Promise<MongoClient> };

export function getClient(): Promise<MongoClient> {
  if (!g.__nafrokMongo) {
    const env = readEnv(mongoEnvSchema);
    const client = new MongoClient(env.MONGODB_URI, {
      maxPoolSize: 5,
      serverSelectionTimeoutMS: 8000,
      appName: "nafrok-blog-engine",
    });
    g.__nafrokMongo = client.connect().catch((err) => {
      g.__nafrokMongo = undefined; // allow a retry on the next call
      throw err;
    });
  }
  return g.__nafrokMongo;
}

export async function getDb(): Promise<Db> {
  const env = readEnv(mongoEnvSchema);
  return (await getClient()).db(env.MONGODB_DB);
}

export async function closeClient(): Promise<void> {
  if (g.__nafrokMongo) {
    const c = await g.__nafrokMongo;
    g.__nafrokMongo = undefined;
    await c.close();
  }
}
