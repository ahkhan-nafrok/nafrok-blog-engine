import { afterAll, expect, it } from "vitest";
import { applyPacketDecision } from "@/engines/research/approval/packet-decide";
import { runArticleWrite } from "@/engines/writer/run";
import { runSeoPrepare } from "@/engines/seo/run";
import { standinDrafter } from "@/engines/seo/draft/standin";
import { loadPublishInput } from "@/engines/publish/load";
import { loadWriterConfig } from "@/lib/config/engine-2";
import { collectionsFor } from "@/lib/db/collections";
import { ensureIndexes } from "@/lib/db/indexes";
import { MongoBriefStore } from "@/lib/db/brief.repo";
import { MongoApprovalStore } from "@/lib/db/approval.repo";
import { MongoArticleStore } from "@/lib/db/articles.repo";
import { MongoPacketSource } from "@/lib/db/packet-source";
import { MongoSeoSource } from "@/lib/db/seo-source";
import { MongoSeoSlugStore } from "@/lib/db/seo-slugs";
import { ensureSeoDatabase } from "@/lib/db/seo-collections";
import { MongoSeoStateStore, MongoSeoPacketStore, MongoSeoOverrideStore } from "@/lib/db/seo-store";
import { MongoPublishSource } from "@/lib/db/pub-source";
import { getDb, closeClient } from "../helpers/integration-db";
import { makeTopic } from "../helpers/memory-brief-store";
import { makePacket } from "../helpers/writer-packet";
import { FakeClient } from "../helpers/writer-client";
import { makeHarness } from "../helpers/seo-memory";
import { ART_ID, TOPIC_ID, newArticle, T0 } from "../helpers/writer-builders";

afterAll(closeClient);

it("keeps the reviewed packet across all four engines and blocks stale SEO", async () => {
  const db = await getDb();
  const site = "nafrok";
  await ensureIndexes(db);
  await ensureSeoDatabase(db, site, T0);
  const cols = collectionsFor(db);
  const briefs = new MongoBriefStore(cols, site);
  const approvals = new MongoApprovalStore(cols.topics, cols.researchRuns, site);
  const topicId = TOPIC_ID;
  await cols.topics.insertOne(makeTopic({ _id: topicId, status: "approved", siteId: site }));
  await briefs.insertPacket(makePacket());
  await briefs.markBriefReady({ topicId, packetVersion: 1, at: T0, note: "ready" });
  await briefs.insertPacket(
    makePacket({ _id: "pkt_" + topicId + "_v2", packetVersion: 2, mustCover: [] }),
  );
  const queue = (packetVersion: number) =>
    applyPacketDecision(approvals, { topicId, packetVersion, decision: "queue", now: T0 });
  expect((await queue(2)).kind).toBe("stale");
  expect(
    (await Promise.all([queue(1), queue(1)])).filter((x) => x.kind === "applied"),
  ).toHaveLength(1);
  const source = new MongoPacketSource(cols, site);
  const topic = await source.getTopic(topicId);
  expect(topic?.packetVersion).toBe(1);
  const store = new MongoArticleStore(cols, site);
  await store.createRequested(newArticle({ packetVersion: topic!.packetVersion! }));
  const seo = makeHarness({ drafter: standinDrafter });
  const articleId = ART_ID;
  const written = await runArticleWrite(
    async () => ({
      store,
      source,
      config: loadWriterConfig(),
      now: () => T0,
      models: ["gpt-6.1-terra"],
      client: new FakeClient() as never,
      usage: {
        runUsage: async () => ({ calls: 4, inputTokens: 8000, outputTokens: 3200, costUsd: 0.02 }),
      },
    }),
    seo.step,
    { articleId },
  );
  expect(written).toMatchObject({ outcome: "drafted" });
  const publisher = new MongoPublishSource(db, site);
  const read = () => loadPublishInput(publisher, site, articleId);
  expect(await read()).toMatchObject({ ok: false, id: "P2" });
  const prepared = await runSeoPrepare(
    async () => ({
      ...seo.deps,
      source: new MongoSeoSource(db, site),
      states: new MongoSeoStateStore(db),
      packets: new MongoSeoPacketStore(db),
      slugs: new MongoSeoSlugStore(db),
      overrides: new MongoSeoOverrideStore(db),
    }),
    seo.step,
    { articleId, mode: "auto", runKey: "first" },
    seo.config,
  );
  expect(prepared, JSON.stringify(prepared)).toMatchObject({ outcome: "ready" });
  expect(await read()).toMatchObject({
    ok: true,
    input: { revision: { revision: 1 }, packet: { articleRevision: 1 } },
  });
  await cols.articles.updateOne({ _id: articleId }, { $set: { currentRevision: 2 } });
  expect(await read()).toMatchObject({ ok: false, id: "P3" });
});
