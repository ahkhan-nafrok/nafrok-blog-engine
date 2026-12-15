/* eslint-disable @typescript-eslint/no-explicit-any -- test fakes of the driver and of Inngest function objects */
import { describe, expect, it, vi } from "vitest";
import { MongoSeoPacketStore, MongoSeoSettingsStore, MongoSeoStateStore } from "@/lib/db/seo-store";
import { seoRequestedEvent, ENGINE2_ARTICLE_DRAFTED, EVENT_SEO_REQUESTED } from "@/inngest/seo-events";
import { EVENT_ARTICLE_DRAFTED } from "@/inngest/writer-events";

vi.mock("@/inngest/client", () => ({ inngest: { createFunction: (opts: unknown) => opts, send: vi.fn() } }));

const NOW = new Date("2026-12-11T00:00:00Z");
const A = "art_00000000-0000-4000-8000-00000000000a";

describe("Engine 3 wiring", () => {
  it("listens for exactly the name Engine 2 announces", () => {
    expect(ENGINE2_ARTICLE_DRAFTED).toBe(EVENT_ARTICLE_DRAFTED);
  });
  it("sweeper requests are per revision and per hour", () => {
    const a = seoRequestedEvent({ articleId: A, revision: 2, at: NOW });
    expect(a.id).toBe(seoRequestedEvent({ articleId: A, revision: 2, at: new Date(NOW.getTime() + 60_000) }).id);
    expect(a.id).not.toBe(seoRequestedEvent({ articleId: A, revision: 2, at: new Date(NOW.getTime() + 2 * 3_600_000) }).id);
    expect(a.name).toBe(EVENT_SEO_REQUESTED);
  });
  it("registers both functions with the right triggers and one-at-a-time", async () => {
    const { seoPrepare } = (await import("@/inngest/functions/seo-prepare")) as never as { seoPrepare: any };
    const { seoSweep } = (await import("@/inngest/functions/seo-sweep")) as never as { seoSweep: any };
    expect(seoPrepare.triggers).toEqual([{ event: "engine2/article.drafted" }, { event: "engine3/seo.requested" }]);
    expect(seoPrepare.concurrency).toEqual({ limit: 1 });
    expect(seoSweep.triggers).toEqual([{ cron: "17 * * * *" }]);
  }, 30_000); // the first import of Inngest's function modules is slow on a cold Windows disk
});

/** A tiny driver fake that records calls, to check the conditions Engine 3 puts on its writes. */
function driver(over: Record<string, unknown> = {}) {
  const calls: Array<[string, ...unknown[]]> = [];
  const col = {
    findOne: async (...a: unknown[]) => { calls.push(["findOne", ...a]); return (over.findOne as any)?.() ?? null; },
    insertOne: async (...a: unknown[]) => { calls.push(["insertOne", ...a]); if (over.insertError) throw over.insertError; },
    updateOne: async (...a: unknown[]) => { calls.push(["updateOne", ...a]); return { matchedCount: (over.matched as number) ?? 1 }; },
    find: (...a: unknown[]) => { calls.push(["find", ...a]); return { toArray: async () => [] }; },
  };
  return { calls, db: { collection: () => col } as never };
}

describe("MongoSeoStateStore", () => {
  const base = { siteId: "nafrok", articleId: A, articleRevision: 1, runId: "r1", mode: "auto" as const, now: NOW };
  it("inserts a new state, and a duplicate key means another run got there first", async () => {
    const d = driver();
    expect(await new MongoSeoStateStore(d.db).claim(base)).toBe("claimed");
    const e = driver({ insertError: Object.assign(new Error("dup"), { code: 11000 }) });
    expect(await new MongoSeoStateStore(e.db).claim(base)).toBe("busy");
  });
  it("takes over an existing state only if it has not changed since it was read", async () => {
    const existing = { _id: `nafrok:${A}`, siteId: "nafrok", articleId: A, status: "ready", articleRevision: 1, updatedAt: NOW, history: [] };
    const d = driver({ findOne: () => existing, matched: 0 });
    expect(await new MongoSeoStateStore(d.db).claim({ ...base, articleRevision: 2 })).toBe("busy");
    const upd = d.calls.find((c) => c[0] === "updateOne")!;
    expect(upd[1]).toEqual({ _id: `nafrok:${A}`, status: "ready", updatedAt: NOW });
  });
  it("finish only applies to the run that holds the claim", async () => {
    const d = driver({ matched: 0 });
    const r = await new MongoSeoStateStore(d.db).finish({ siteId: "nafrok", articleId: A, runId: "r1", articleRevision: 1, now: NOW, status: "ready", packetId: "seo_x" });
    expect(r).toBe("stale");
    expect(d.calls[0]![1]).toEqual({ _id: `nafrok:${A}`, status: "preparing", runId: "r1" });
  });
});

describe("other Mongo stores", () => {
  it("packet insert maps a duplicate key; next revision starts at 1", async () => {
    const e = driver({ insertError: Object.assign(new Error("dup"), { code: 11000 }) });
    expect(await new MongoSeoPacketStore(e.db).insert({} as never)).toBe("duplicate");
    expect(await new MongoSeoPacketStore(driver().db).nextSeoRevision("nafrok", A, 1)).toBe(1);
  });
  it("a missing settings row counts as paused", async () => {
    expect(await new MongoSeoSettingsStore(driver().db).isPaused("nafrok")).toBe(true);
    expect(await new MongoSeoSettingsStore(driver({ findOne: () => ({ paused: false }) }).db).isPaused("nafrok")).toBe(false);
  });
});

describe("production drafter choice", () => {
  it("is inert unless SEO_DRAFTER is exactly 'standin'", async () => {
    vi.doMock("@/lib/db/client", () => ({ getDb: async () => ({}) }));
    const { pickDrafter } = await import("@/lib/seo-deps");
    expect(pickDrafter(undefined).ready).toBe(false);
    expect(pickDrafter("").ready).toBe(false);
    expect(pickDrafter("STANDIN").ready).toBe(false);
    expect(pickDrafter("standin").ready).toBe(true);
    expect(pickDrafter("standin").id).toBe("standin-v1");
  });
});
