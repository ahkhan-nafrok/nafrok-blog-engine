import { randomUUID } from "node:crypto";
import { MongoClient } from "mongodb";

// No application URI, defaults or database name can enter the integration suite.
// directConnection prevents discovery of other members through a local replica set.
const name = "nafrok_it_" + randomUUID().replaceAll("-", "");
const client = new MongoClient("mongodb://127.0.0.1:27179/?directConnection=true", {
  serverSelectionTimeoutMS: 3000,
});
const db = client.db(name);
let connected = false;

export async function getDb() {
  if (!connected) {
    await client.connect();
    connected = true;
  }
  return db;
}

export async function closeClient() {
  try {
    if (connected && db.databaseName === name && /^nafrok_it_[a-f0-9]{32}$/.test(name)) {
      await db.dropDatabase();
    }
  } finally {
    await client.close();
  }
}
