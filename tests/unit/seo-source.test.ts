/* eslint-disable @typescript-eslint/no-explicit-any -- these tests build deliberately malformed or partial records and fake drivers */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MongoSeoSource } from "@/lib/db/seo-source";
import { ensureSeoDatabase, SEO_COLLECTION_NAMES, SEO_INDEXES } from "@/lib/db/seo-collections";
import { COLLECTION_NAMES } from "@/lib/db/collections";

type Call = { collection: string; method: string; args: any[] };

function fakeDb(calls: Call[]) {
  const settings = new Map<string, any>();
  return {
    collection: (collection: string) => ({
      findOne: async (...args: any[]) => (calls.push({ collection, method: "findOne", args }), settings.get(args[0]._id) ?? null),
      find: (...args: any[]) => {
        calls.push({ collection, method: "find", args });
        const chain = { sort: () => chain, limit: () => chain, toArray: async () => [{ _id: "art_1", currentRevision: 2 }] };
        return chain;
      },
      createIndexes: async (specs: any[]) => (calls.push({ collection, method: "createIndexes", args: [specs] }), specs.map((s) => s.name)),
      updateOne: async (filter: any, update: any, options: any) => {
        calls.push({ collection, method: "updateOne", args: [filter, update, options] });
        if (!settings.has(filter._id)) settings.set(filter._id, { ...update.$setOnInsert });
      },
    }),
  } as any;
}

describe("Engine 3 upstream access", () => {
  it("the source file contains no write operation", () => {
    const text = readFileSync("src/lib/db/seo-source.ts", "utf8");
    expect(text).not.toMatch(/\.(insert\w*|update\w*|replace\w*|delete\w*|findOneAnd\w+|bulkWrite|drop\w*|createIndex\w*|rename|aggregate|command|watch|initialize\w*BulkOp|withTransaction)\s*\(/);
  });

  it("always filters by site and asks for the exact revision and packet version", async () => {
    const calls: Call[] = [];
    const s = new MongoSeoSource(fakeDb(calls), "nafrok");
    await s.getArticle("art_1");
    await s.getRevision("art_1", 3);
    await s.getPacket("top_1", 2);
    expect(await s.listDrafted(5)).toEqual([{ articleId: "art_1", currentRevision: 2 }]);
    expect(calls.map((c) => c.collection)).toEqual(["articles", "articleRevisions", "topicPackets", "articles"]);
    expect(calls.every((c) => c.args[0].siteId === "nafrok")).toBe(true);
    expect(calls[1]!.args[0].revision).toBe(3);
    expect(calls[2]!.args[0].packetVersion).toBe(2);
    expect(calls[3]!.args[0].status).toBe("drafted");
  });
});

describe("Engine 3 database", () => {
  it("shares no collection name with the other engines", () => {
    const theirs: string[] = Object.values(COLLECTION_NAMES);
    expect(Object.values(SEO_COLLECTION_NAMES).filter((n) => theirs.includes(n))).toEqual([]);
  });

  it("init touches only its own collections and starts paused", async () => {
    const calls: Call[] = [];
    const db = fakeDb(calls);
    expect((await ensureSeoDatabase(db, "nafrok")).paused).toBe(true);
    expect((await ensureSeoDatabase(db, "nafrok")).paused).toBe(true);
    const own: string[] = Object.values(SEO_COLLECTION_NAMES);
    expect(calls.filter((c) => !own.includes(c.collection))).toEqual([]);
  });

  it("declares the unique indexes the design needs (names only: real uniqueness needs a live database)", () => {
    const unique = Object.values(SEO_INDEXES).flat().filter((i) => i.unique).map((i) => i.name);
    expect(unique).toEqual(["uniq_article_rev_seo", "uniq_site_article", "uniq_article_field", "uniq_active_slug_per_article"]);
  });
});
