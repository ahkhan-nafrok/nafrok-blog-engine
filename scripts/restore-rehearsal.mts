import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { MongoClient } from "mongodb";
import { ensureIndexes } from "../src/lib/db/indexes";
import { ensureSeoDatabase } from "../src/lib/db/seo-collections";
import { ensurePubDatabase } from "../src/lib/db/pub-collections";

// Synthetic data only. Never read app credentials or accept a database target.
const uri = "mongodb://127.0.0.1:27179/?directConnection=true";
const mongo = new MongoClient(uri, { serverSelectionTimeoutMS: 3000 });
const id = randomUUID().replaceAll("-", "");
const source = mongo.db("nafrok_drill_" + id);
const restored = mongo.db("nafrok_copy_" + id);
await mongo.connect();
try {
  await ensureIndexes(source);
  await ensureSeoDatabase(source, "nafrok");
  await ensurePubDatabase(source, "nafrok", new Date());
  const names = async (db: typeof source) =>
    (await db.listCollections().toArray()).map((c) => c.name).sort();
  const collections = await names(source);
  for (const name of collections) {
    await source.collection(name).insertOne({ siteId: "drill", sample: name, date: new Date() });
  }
  const archive = execFileSync("mongodump", [
    "--uri",
    uri,
    "--db",
    source.databaseName,
    "--gzip",
    "--archive",
    "--quiet",
  ]);
  execFileSync(
    "mongorestore",
    [
      "--uri",
      uri,
      "--gzip",
      "--archive",
      "--stopOnError",
      "--quiet",
      "--nsFrom",
      source.databaseName + ".*",
      "--nsTo",
      restored.databaseName + ".*",
    ],
    { input: archive },
  );
  assert.deepEqual(await names(restored), collections);
  for (const name of collections) {
    const read = async (db: typeof source) => ({
      rows: await db.collection(name).find().sort({ _id: 1 }).toArray(),
      indexes: (await db.collection(name).indexes()).sort((a, b) =>
        String(a.name).localeCompare(String(b.name)),
      ),
    });
    assert.deepEqual(await read(restored), await read(source), name);
  }
  console.log("Verified documents and indexes across", collections.length, "local collections.");
} finally {
  try {
    await Promise.all([source.dropDatabase(), restored.dropDatabase()]);
  } finally {
    await mongo.close();
  }
}
