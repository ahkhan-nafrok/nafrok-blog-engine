/* eslint-disable @typescript-eslint/no-explicit-any -- in-memory fakes of the database ports */
import { claimDecision, nextCrashes, nextRetries, seoStateId } from "@/engines/seo/state";
import type { SeoBudget, SeoDrafter, SeoOverrideStore, SeoPacketStore, SeoSettingsStore, SeoSlugStore, SeoSource, SeoStateStore } from "@/engines/seo/ports";
import type { SeoDepsFactory, SeoRunDeps, SeoStepApi } from "@/engines/seo/run";
import { loadSeoConfig } from "@/lib/config/engine-3";
import type { SeoOverrideDoc, SeoPacketDoc, SeoSlugDoc, SeoStateDoc } from "@/schemas/seo/store";
import { firstArticle } from "./seo-fixture";
import { slugKey } from "@/engines/seo/slugs";

export const SITE = "nafrok";

/** Article source whose current revision can move, like a human edit would. */
export function movingSource() {
  const data = firstArticle();
  const revisions = new Map<number, any>([[data.revision.revision, data.revision]]);
  const source: SeoSource & { data: typeof data; edit(): number; setStatus(s: string): void } = {
    data,
    async getArticle(id) { return data.article._id === id ? structuredClone(data.article) : null; },
    async getRevision(id, n) { return data.article._id === id ? structuredClone(revisions.get(n) ?? null) : null; },
    async getPacket(topic, v) { return data.packet.topicId === topic && data.packet.packetVersion === v ? structuredClone(data.packet) : null; },
    async listDrafted() { return data.article.status === "drafted" ? [{ articleId: data.article._id, currentRevision: data.article.currentRevision }] : []; },
    async listDraftedPage(after, limit) { return (await this.listDrafted(limit)).filter((d) => after === null || d.articleId > after); },
    edit() {
      const n = data.article.currentRevision + 1;
      revisions.set(n, { ...data.revision, revision: n, bodyMarkdown: `${data.revision.bodyMarkdown}\n\nAn extra paragraph added in revision ${n}.` });
      data.article.currentRevision = n;
      return n;
    },
    setStatus(s) { data.article.status = s; },
  };
  return source;
}

export function memoryStores(clock: { now: Date }) {
  const states = new Map<string, SeoStateDoc>();
  const packets: SeoPacketDoc[] = [];
  const slugRows = new Map<string, SeoSlugDoc>();
  const overrides: SeoOverrideDoc[] = [];
  const flags = { paused: false, failFinishOnce: false };

  const stateStore: SeoStateStore = {
    async get(s, a) { return structuredClone(states.get(seoStateId(s, a)) ?? null); },
    async getMany(s, ids) { return ids.map((i) => states.get(seoStateId(s, i))).filter((x): x is SeoStateDoc => !!x).map((x) => structuredClone(x)); },
    async claim(a) {
      const id = seoStateId(a.siteId, a.articleId);
      const doc = states.get(id) ?? null;
      const d = claimDecision(doc, a);
      if (d === "dead") { if (!doc) return "skip"; doc.status = "failed"; doc.failure = { kind: "crashed", reason: "died", at: a.now }; delete doc.runId; return "skip"; }
      if (d !== "claim") return d;
      const entry = { status: "preparing" as const, at: a.now, by: "system" as const };
      states.set(id, { ...(doc ?? { _id: id, siteId: a.siteId, articleId: a.articleId, history: [], createdAt: a.now }), articleRevision: a.articleRevision, status: "preparing", runId: a.runId, crashes: nextCrashes(doc, a.runId), retries: nextRetries(doc, a), salted: a.salted ?? false, updatedAt: a.now, failure: undefined, history: [...(doc?.history ?? []), entry] } as SeoStateDoc);
      return "claimed";
    },
    async touch(s, a, runId, now) { const d = states.get(seoStateId(s, a)); if (d && d.status === "preparing" && d.runId === runId) { d.updatedAt = now; return true; } return false; },
    async finish(a) {
      if (flags.failFinishOnce) { flags.failFinishOnce = false; throw new Error("database blip"); }
      const d = states.get(seoStateId(a.siteId, a.articleId));
      if (!d || d.status !== "preparing" || d.runId !== a.runId) return "stale";
      d.status = a.status; d.articleRevision = a.articleRevision; d.updatedAt = a.now; delete d.runId;
      if (a.packetId) d.currentPacketId = a.packetId;
      d.failure = a.failure ? { kind: a.failure.kind, reason: a.failure.reason, at: a.now } : undefined;
      d.history.push({ status: a.status, at: a.now, by: "system" });
      return "applied";
    },
  };
  const packetStore: SeoPacketStore = {
    async findByHash(s, a, r, h) { return structuredClone([...packets].reverse().find((p) => p.siteId === s && p.articleId === a && p.articleRevision === r && p.inputHash === h) ?? null); },
    async nextSeoRevision(s, a, r) { return Math.max(0, ...packets.filter((p) => p.siteId === s && p.articleId === a && p.articleRevision === r).map((p) => p.seoRevision)) + 1; },
    async findLatest(s, a, r) { return structuredClone([...packets].filter((p) => p.siteId === s && p.articleId === a && p.articleRevision === r).sort((x, y) => y.seoRevision - x.seoRevision)[0] ?? null); },
    async findLatestModel(s, a, r) { return structuredClone([...packets].filter((p) => p.siteId === s && p.articleId === a && p.articleRevision === r && p.source === "engine3").sort((x, y) => y.seoRevision - x.seoRevision)[0] ?? null); },
    async get(s, id) { return structuredClone(packets.find((p) => p.siteId === s && p._id === id) ?? null); },
    async listForArticle(s, a, n) { return structuredClone(packets.filter((p) => p.siteId === s && p.articleId === a).reverse().slice(0, n)); },
    async insert(doc) {
      if (packets.some((p) => p.articleId === doc.articleId && p.articleRevision === doc.articleRevision && p.seoRevision === doc.seoRevision)) return "duplicate";
      packets.push(structuredClone(doc));
      return "inserted";
    },
  };
  const slugStore: SeoSlugStore = {
    async get(s, slug) { return structuredClone(slugRows.get(slugKey(s, slug)) ?? null); },
    async getActive(s, a) { return structuredClone([...slugRows.values()].find((r) => r.siteId === s && r.articleId === a && r.active) ?? null); },
    async listForArticle(s, a) { return structuredClone([...slugRows.values()].filter((r) => r.siteId === s && r.articleId === a)); },
    async insert(d) { if (slugRows.has(d._id)) return "duplicate"; slugRows.set(d._id, { ...d }); return "inserted"; },
    async setActive(s, slug, active) {
      const r = slugRows.get(slugKey(s, slug));
      if (!r) return false;
      if (active && [...slugRows.values()].some((x) => x.articleId === r.articleId && x.active && x !== r)) return false;
      r.active = active;
      return true;
    },
    async remove(s, slug) { const r = slugRows.get(slugKey(s, slug)); if (r && r.state === "reserved" && !r.active) slugRows.delete(slugKey(s, slug)); },
  };
  const overrideStore: SeoOverrideStore = {
    async list(s, a) { return structuredClone(overrides.filter((o) => o.siteId === s && o.articleId === a)); },
    async set(doc) { const i = overrides.findIndex((o) => o._id === doc._id); if (i >= 0) overrides[i] = structuredClone(doc); else overrides.push(structuredClone(doc)); },
    async remove(s, a, f) { const i = overrides.findIndex((o) => o.siteId === s && o.articleId === a && o.field === f); if (i >= 0) overrides.splice(i, 1); },
  };
  const settings: SeoSettingsStore = { async isPaused() { return flags.paused; }, async setPaused(_s, p) { flags.paused = p; } };
  return { states, packets, slugRows, overrides, flags, stateStore, packetStore, slugStore, overrideStore, settings, clock };
}

export type Harness = ReturnType<typeof makeHarness>;

export function makeHarness(opts: { drafter: SeoDrafter; budget?: SeoBudget; config?: ReturnType<typeof loadSeoConfig> }) {
  const clock = { now: new Date("2026-12-11T00:00:00Z") };
  const source = movingSource();
  const m = memoryStores(clock);
  let n = 0;
  const config = opts.config ?? loadSeoConfig();
  const deps: SeoRunDeps = {
    source, slugs: m.slugStore, states: m.stateStore, packets: m.packetStore, overrides: m.overrideStore, settings: m.settings,
    budget: opts.budget ?? { monthToDateUsd: async () => 0 },
    drafter: opts.drafter, config, now: () => clock.now,
    newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
  };
  const factory: SeoDepsFactory = async () => deps;
  /** Like Inngest: each step result is saved as JSON, so a Date or a function would not survive. */
  const steps: string[] = [];
  const step: SeoStepApi = { async run(name, fn) { steps.push(name); const r = await fn(); return r === undefined ? r : JSON.parse(JSON.stringify(r)); } };
  return { ...m, source, deps, factory, step, steps, config, articleId: source.data.article._id as string };
}
