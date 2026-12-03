import { describe, expect, it } from "vitest";
import { classifyFailure } from "@/engines/writer/failure";
import { runArticleWrite, type WriterRunDeps, type WriterStepApi } from "@/engines/writer/run";
import { loadWriterConfig } from "@/lib/config/engine-2";
import { MemoryArticleStore, MemoryPacketSource } from "../helpers/memory-article-store";
import { makePacket } from "../helpers/writer-packet";
import { ART_ID, newArticle, T0, TOPIC_ID } from "../helpers/writer-builders";

const config = loadWriterConfig();

function modelError(kind: string): Error {
  return Object.assign(new Error(`model failed: ${kind}`), { name: "ModelError", kind });
}

const FILLER = ["teams", "keep", "deals", "moving", "when", "each", "row", "names", "owner", "step", "plain", "notes", "stay", "honest", "review", "habit", "column", "sheet", "reader", "quickly", "act", "write", "clear", "simple", "weekly", "check", "follow", "lead", "call", "reply", "stage", "move", "track", "source", "next", "date", "buyer", "quote", "talk", "close"];

let rng = 12345;
/** Exactly `n` words, no digits, in sentences of ten and paragraphs of four sentences. A running generator keeps every paragraph different. */
function words(n: number): string {
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    rng = (rng * 1103515245 + 12345) % 2147483648;
    let w = FILLER[rng % FILLER.length] ?? "word";
    if (i % 10 === 9 || i === n - 1) w += ".";
    if (i % 40 === 39 && i !== n - 1) w += "\n\n";
    out.push(w);
  }
  return out.join(" ").replace(/\n\n /g, "\n\n");
}

const OUTLINE = {
  title: "Sales Pipeline Template for Indian SMEs",
  summary: "A simple spreadsheet pipeline template and when to move it into a CRM. Built for owners who track deals on WhatsApp.",
  sections: [
    { heading: "", purpose: "Answer what a sales pipeline template is.", covers: ["m1"], kind: "intro", targetWords: 150 },
    { heading: "The fields to track", purpose: "List the columns.", covers: ["m1", "m2"], kind: "body", targetWords: 200 },
    { heading: "Example stages", purpose: "Suggest stages.", covers: ["m3"], kind: "body", targetWords: 250 },
    { heading: "Handling WhatsApp leads", purpose: "Record source and next action.", covers: ["m4"], kind: "body", targetWords: 200 },
    { heading: "Keeping it current", purpose: "Upkeep habits.", covers: ["m5"], kind: "body", targetWords: 150 },
    { heading: "When to move to a CRM", purpose: "Signs and handoff.", covers: ["m6"], kind: "cta", targetWords: 150 },
  ],
};

class FakeClient {
  calls = 0;
  stages: string[] = [];
  /** 1-based call number to fail, and with what. */
  failAt: { n: number; err: Error } | null = null;
  /** Extra text added to the closing section of the draft (to plant a fault that only the post-checks catch). */
  closingExtra = "";

  async call(req: { stage: string; input: { trusted: { sections?: Array<{ id: string; kind: string; targetWords: number }> } } }) {
    this.calls++;
    this.stages.push(req.stage);
    if (this.failAt && this.failAt.n === this.calls) throw this.failAt.err;
    const usage = { model: "gpt-6.1-terra", inputTokens: 2000, outputTokens: 800, costUsd: 0.005 };
    if (req.stage === "e2_outline") return { output: OUTLINE, usage };
    const sections = (req.input.trusted.sections ?? []).map((s) => {
      let md = words(s.targetWords - (s.kind === "cta" ? 8 : 0));
      if (s.id === "s1") md = `A sales pipeline template is a simple sheet that shows where every deal stands. ${md.replace(/^\S+ \S+ \S+ \S+ \S+ \S+ \S+ \S+ \S+ \S+ \S+ \S+ \S+ \S+ \S+ /, "")}`;
      if (s.kind === "cta") md += `\n\nIf you want help, talk to NAFROK about {{CTA}}. ${this.closingExtra}`;
      return { id: s.id, markdown: md };
    });
    return { output: { sections, summary: "Covered these sections plainly.", claimsToVerify: [], factsUsed: [] }, usage };
  }
}

function setup(over: { packet?: Parameters<typeof makePacket>[0]; topicStatus?: string } = {}) {
  const store = new MemoryArticleStore();
  const source = new MemoryPacketSource();
  source.addTopic({ topicId: TOPIC_ID, siteId: "nafrok", displayKeyword: "Sales pipeline template", status: over.topicStatus ?? "queued", updatedAt: T0 });
  source.packets.push(makePacket(over.packet));
  const client = new FakeClient();
  const deps: WriterRunDeps = {
    store, source, config, now: () => new Date("2026-12-02T10:00:00Z"), models: ["gpt-6.1-terra"],
    client: client as never,
    usage: { runUsage: async () => ({ calls: 4, inputTokens: 8000, outputTokens: 3200, costUsd: 0.02 }) },
  };
  return { store, source, client, deps };
}

/** A step API like Inngest's: a step that already ran returns its saved result instead of running again. */
function memoSteps(names: string[] = []): WriterStepApi & { cache: Map<string, unknown> } {
  const cache = new Map<string, unknown>();
  return {
    cache,
    async run<T>(name: string, fn: () => Promise<T>): Promise<T> {
      if (cache.has(name)) return cache.get(name) as T;
      names.push(name);
      const v = JSON.parse(JSON.stringify(await fn())) as T; // results must be plain JSON, as in Inngest
      cache.set(name, v);
      return v;
    },
  };
}

async function request(store: MemoryArticleStore) {
  await store.createRequested(newArticle());
}

describe("runArticleWrite: the happy path", () => {
  it("writes an outline, three units, one revision, and moves the topic to written", async () => {
    const t = setup();
    await request(t.store);
    const names: string[] = [];
    const out = await runArticleWrite(async () => t.deps, memoSteps(names), { articleId: ART_ID });
    expect(out).toMatchObject({ outcome: "drafted", articleId: ART_ID, revision: 1, failed: [] });
    expect(names).toEqual(["start", "outline", "unit-1", "unit-2", "unit-3", "finish"]);
    expect(t.client.stages).toEqual(["e2_outline", "e2_draft", "e2_draft", "e2_draft"]);
    const a = await t.store.get(ART_ID);
    expect(a).toMatchObject({ status: "drafted", currentRevision: 1, draftUnits: [] });
    expect(t.store.revisions).toHaveLength(1);
    expect(t.store.revisions[0]).toMatchObject({ source: "engine2", tokens: { input: 8000, output: 3200 }, costUsd: 0.02, models: ["gpt-6.1-terra"] });
    expect(t.source.topics.get(TOPIC_ID)?.status).toBe("written");
  });

  it("a repeated event changes nothing: no model call, one revision, one topic move", async () => {
    const t = setup();
    await request(t.store);
    await runArticleWrite(async () => t.deps, memoSteps(), { articleId: ART_ID });
    const calls = t.client.calls;
    const again = await runArticleWrite(async () => t.deps, memoSteps(), { articleId: ART_ID });
    expect(again).toEqual({ outcome: "skipped", reason: "already_drafted" });
    expect(t.client.calls).toBe(calls);
    expect(t.store.revisions).toHaveLength(1);
    expect(t.source.topics.get(TOPIC_ID)?.statusHistory.filter((h) => h.to === "written")).toHaveLength(1);
  });

  it("an unknown article is skipped", async () => {
    const t = setup();
    expect(await runArticleWrite(async () => t.deps, memoSteps(), { articleId: ART_ID })).toEqual({ outcome: "skipped", reason: "article_not_found" });
  });
});

describe("runArticleWrite: held, not failed", () => {
  it("a post-check failure holds the article, keeps the revision, and still moves the topic", async () => {
    const t = setup();
    t.client.closingExtra = "Most teams lose 37% of leads in a week.";
    await request(t.store);
    const out = await runArticleWrite(async () => t.deps, memoSteps(), { articleId: ART_ID });
    expect(out).toMatchObject({ outcome: "held", failed: ["C5"] });
    expect((await t.store.get(ART_ID))?.status).toBe("held");
    expect(t.store.revisions[0]?.checks.passed).toBe(false);
    expect(t.source.topics.get(TOPIC_ID)?.status).toBe("written");
  });
});

describe("runArticleWrite: failures are recorded, never looped", () => {
  it("a technical model error fails the article, keeps finished work, and Try again resumes from the failed unit", async () => {
    const t = setup();
    await request(t.store);
    t.client.failAt = { n: 3, err: modelError("provider_error") }; // outline, unit-1 ok, unit-2 fails
    const out = await runArticleWrite(async () => t.deps, memoSteps(), { articleId: ART_ID });
    expect(out).toMatchObject({ outcome: "failed", kind: "technical" });
    const failed = await t.store.get(ART_ID);
    expect(failed).toMatchObject({ status: "failed", failure: { kind: "technical", step: "unit-2" } });
    expect(failed?.outline).toBeDefined();
    expect(failed?.draftUnits.map((u) => u.unit)).toEqual([1]);
    expect(t.source.topics.get(TOPIC_ID)?.status).toBe("queued");

    expect(await t.store.retry(ART_ID, T0)).toBe("applied");
    const before = t.client.calls;
    const again = await runArticleWrite(async () => t.deps, memoSteps(), { articleId: ART_ID });
    expect(again.outcome).toBe("drafted");
    expect(t.client.calls - before).toBe(2); // units 2 and 3 only: no second outline, no repeat of unit 1
    expect(t.store.revisions).toHaveLength(1);
    expect(t.source.topics.get(TOPIC_ID)?.status).toBe("written");
  });

  it("a spend or run limit fails with spend_cap and does not throw", async () => {
    const t = setup();
    await request(t.store);
    t.client.failAt = { n: 1, err: modelError("budget_exceeded") };
    const out = await runArticleWrite(async () => t.deps, memoSteps(), { articleId: ART_ID });
    expect(out).toMatchObject({ outcome: "failed", kind: "spend_cap" });
    expect((await t.store.get(ART_ID))?.failure?.reason).not.toMatch(/model failed/); // reason is ours, never the error text
  });

  it("a rate limit fails with rate_limited", async () => {
    const t = setup();
    await request(t.store);
    t.client.failAt = { n: 1, err: modelError("rate_limited") };
    expect(await runArticleWrite(async () => t.deps, memoSteps(), { articleId: ART_ID })).toMatchObject({ outcome: "failed", kind: "rate_limited" });
  });

  it("an unknown error is rethrown for Inngest to retry, and the article is left writing", async () => {
    const t = setup();
    await request(t.store);
    t.client.failAt = { n: 1, err: new Error("connection reset") };
    await expect(runArticleWrite(async () => t.deps, memoSteps(), { articleId: ART_ID })).rejects.toThrow("connection reset");
    expect((await t.store.get(ART_ID))?.status).toBe("writing");
  });

  it("a topic that is no longer queued fails the article at the start, with no model call", async () => {
    const t = setup({ topicStatus: "rejected" });
    await request(t.store);
    const out = await runArticleWrite(async () => t.deps, memoSteps(), { articleId: ART_ID });
    expect(out).toMatchObject({ outcome: "failed", kind: "topic_changed" });
    expect(t.client.calls).toBe(0);
  });

  it("a newer brief than the article started from fails with topic_changed", async () => {
    const t = setup();
    t.source.packets.push(makePacket({ packetVersion: 2, _id: `pkt_${TOPIC_ID}_v2` }));
    await request(t.store);
    expect(await runArticleWrite(async () => t.deps, memoSteps(), { articleId: ART_ID })).toMatchObject({ outcome: "failed", kind: "topic_changed" });
  });

  it("an unusable brief fails with packet_invalid", async () => {
    const t = setup({ packet: { mustCover: [] } });
    await request(t.store);
    expect(await runArticleWrite(async () => t.deps, memoSteps(), { articleId: ART_ID })).toMatchObject({ outcome: "failed", kind: "packet_invalid" });
    expect(t.client.calls).toBe(0);
  });

  it("a missing brief fails with packet_invalid", async () => {
    const t = setup();
    t.source.packets.length = 0;
    await request(t.store);
    expect(await runArticleWrite(async () => t.deps, memoSteps(), { articleId: ART_ID })).toMatchObject({ outcome: "failed", kind: "packet_invalid" });
  });
});

describe("runArticleWrite: replay safety", () => {
  it("if the topic move throws after the revision was saved, the replayed finish only finishes the move", async () => {
    const t = setup();
    await request(t.store);
    const real = t.source.markWritten.bind(t.source);
    let first = true;
    t.source.markWritten = async (a) => {
      if (first) { first = false; throw new Error("db blip"); }
      return real(a);
    };
    const steps = memoSteps();
    await expect(runArticleWrite(async () => t.deps, steps, { articleId: ART_ID })).rejects.toThrow("db blip");
    expect((await t.store.get(ART_ID))?.status).toBe("drafted");
    expect(t.source.topics.get(TOPIC_ID)?.status).toBe("queued");
    const calls = t.client.calls;
    const out = await runArticleWrite(async () => t.deps, steps, { articleId: ART_ID }); // same memoised steps, like Inngest
    expect(out.outcome).toBe("drafted");
    expect(t.client.calls).toBe(calls);
    expect(t.store.revisions).toHaveLength(1);
    expect(t.source.topics.get(TOPIC_ID)?.status).toBe("written");
  });
});

describe("classifyFailure", () => {
  it("maps model error kinds, tolerating the exact wording", () => {
    expect(classifyFailure(modelError("rate_limited"))?.kind).toBe("rate_limited");
    expect(classifyFailure(modelError("spend_cap"))?.kind).toBe("spend_cap");
    expect(classifyFailure(modelError("run_budget"))?.kind).toBe("spend_cap");
    expect(classifyFailure(modelError("truncated"))?.kind).toBe("technical");
    expect(classifyFailure(modelError("oversize"))?.kind).toBe("technical");
  });
  it("maps the writer's own errors to pipeline, with our wording", () => {
    const e = Object.assign(new Error("x"), { name: "DraftInvalidError", problems: ["s2: 20 words; aim for about 200"] });
    expect(classifyFailure(e)).toMatchObject({ kind: "pipeline" });
    expect(classifyFailure(e)?.reason).toMatch(/aim for about 200/);
    expect(classifyFailure(Object.assign(new Error("bad order"), { name: "DraftOrderError" }))?.kind).toBe("pipeline");
  });
  it("returns null for anything unknown so it is retried, not filed", () => {
    expect(classifyFailure(new Error("socket hang up"))).toBeNull();
    expect(classifyFailure("string")).toBeNull();
  });
});
