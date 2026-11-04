import { closeClient, getDb } from "../src/lib/db/client";

const db = await getDb();
const res = await db.command({ ping: 1 });
console.log("Mongo ping:", res.ok === 1 ? "OK" : res);
await closeClient();
