import { standinDrafter } from "@/engines/seo/draft/standin";
import { runSeoPrepare } from "@/engines/seo/run";
import type { PublishDeps, PublishStepApi } from "@/engines/publish/deps";
import type { LinkChecker, PubImageStore, PubPostStore, PubSettingsStore, PubSnapshotStore, PubStateStore, PublishSource, SlugFreezer } from "@/engines/publish/ports";
import { claimDecision, nextCrashes } from "@/engines/publish/state";
import { loadPubConfig } from "@/lib/config/engine-4";
import { postKey, pubStateId, type PubImageDoc, type PubPostDoc, type PubSnapshotDoc, type PubStateDoc } from "@/schemas/publish/store";
import { makeHarness } from "./seo-memory";

export const SITE = "nafrok";
const HISTORY_KEEP = 40;

function memoryPubStores(clock: { now: Date }) {
  const states = new Map<string, PubStateDoc>();
  const images = new Map<string, PubImageDoc>();
  const snapshots = new Map<string, PubSnapshotDoc>();
  const posts = new Map<string, PubPostDoc>();
  const flags = { paused: false, failSnapshotInsertOnce: false, failFinishOnce: false, failSetGoneOnce: false, slugFreezeOk: true, freezeCalls: [] as string[] };
  const hist = (d: PubStateDoc, event: string, at: Date, by: string, note?: string) => {
    d.history.push({ event, at, by, ...(note ? { note } : {}) });
    if (d.history.length > HISTORY_KEEP) d.history.splice(0, d.history.length - HISTORY_KEEP);
  };
  const cur = (s: string, a: string) => states.get(pubStateId(s, a));
  const clearApproval = (d: PubStateDoc) => { delete d.approval; delete d.publishAt; delete d.failure; };

  const stateStore: PubStateStore = {
    async get(s, a) { return structuredClone(cur(s, a) ?? null); },
    async getMany(s, ids) { return ids.map((i) => cur(s, i)).filter((x): x is PubStateDoc => !!x).map((x) => structuredClone(x)); },
    async ensure(s, a, now) {
      if (!cur(s, a)) states.set(pubStateId(s, a), { _id: pubStateId(s, a), siteId: s, articleId: a, status: "draft", history: [], createdAt: now, updatedAt: now } as PubStateDoc);
      return structuredClone(cur(s, a)!);
    },
    async setImage(a) {
      const d = cur(a.siteId, a.articleId);
      if (!d || d.status === "publishing") return false;
      d.imageId = a.imageId; d.alt = { text: a.alt, confirmed: false }; d.status = "draft"; clearApproval(d); d.updatedAt = a.now; hist(d, "image_uploaded", a.now, a.by);
      return true;
    },
    async setAlt(a) {
      const d = cur(a.siteId, a.articleId);
      if (!d || d.status === "publishing" || !d.imageId) return false;
      if (d.alt?.text === a.text && d.alt?.confirmed === a.confirmed) return true;
      d.alt = { text: a.text, confirmed: a.confirmed }; d.status = "draft"; clearApproval(d); d.updatedAt = a.now; hist(d, a.confirmed ? "alt_confirmed" : "alt_edited", a.now, a.by);
      return true;
    },
    async approve(a) {
      const d = cur(a.siteId, a.articleId);
      if (!d || !["draft", "held", "approved"].includes(d.status) || d.imageId !== a.approval.imageId || d.alt?.text !== a.approval.altText || !d.alt?.confirmed) return false;
      d.status = "approved"; d.approval = structuredClone(a.approval); delete d.publishAt; delete d.failure; d.updatedAt = a.now; hist(d, "approved", a.now, a.approval.by);
      return true;
    },
    async withdraw(a) {
      const d = cur(a.siteId, a.articleId);
      if (!d || !["approved", "scheduled", "held"].includes(d.status)) return false;
      d.status = "draft"; delete d.approval; delete d.publishAt; d.updatedAt = a.now; hist(d, "withdrawn", a.now, a.by);
      return true;
    },
    async schedule(a) {
      const d = cur(a.siteId, a.articleId);
      if (!d || !["approved", "scheduled"].includes(d.status) || !d.approval) return false;
      d.status = "scheduled"; d.publishAt = a.publishAt; d.updatedAt = a.now; hist(d, "scheduled", a.now, a.by);
      return true;
    },
    async cancelSchedule(a) {
      const d = cur(a.siteId, a.articleId);
      if (!d || d.status !== "scheduled") return false;
      d.status = "approved"; delete d.publishAt; d.updatedAt = a.now; hist(d, "schedule_cancelled", a.now, a.by);
      return true;
    },
    async claim(a) {
      const d = cur(a.siteId, a.articleId) ?? null;
      const decision = claimDecision(d, a);
      if (decision === "skip" || decision === "busy") return decision;
      if (!d) return "skip";
      if (decision === "dead") { d.status = "held"; d.failure = { kind: "crashed", reason: "died", at: a.now }; delete d.runId; delete d.publishAt; d.updatedAt = a.now; return "skip"; }
      d.crashes = nextCrashes(d, decision, a.runId); d.status = "publishing"; d.runId = a.runId; delete d.failure; d.updatedAt = a.now; hist(d, decision === "takeover" ? "takeover" : "publishing", a.now, "system", a.mode);
      return "claimed";
    },
    async touch(s, a, runId, now) { const d = cur(s, a); if (d && d.status === "publishing" && d.runId === runId) { d.updatedAt = now; return true; } return false; },
    async finishLive(a) {
      if (flags.failFinishOnce) { flags.failFinishOnce = false; throw new Error("database blip"); }
      const d = cur(a.siteId, a.articleId);
      if (!d || d.status !== "publishing" || d.runId !== a.runId) return "stale";
      d.status = "draft"; d.live = structuredClone(a.live); delete d.runId; delete d.approval; delete d.publishAt; delete d.failure; delete d.crashes; d.updatedAt = a.now; hist(d, "published", a.now, "system", `version ${a.live.version}`);
      return "applied";
    },
    async finishHeld(a) {
      const d = cur(a.siteId, a.articleId);
      if (!d || d.status !== "publishing" || d.runId !== a.runId) return "stale";
      d.status = "held"; d.failure = { kind: a.failure.kind, reason: a.failure.reason, at: a.now }; delete d.runId; delete d.publishAt; d.updatedAt = a.now; hist(d, "held", a.now, "system", a.failure.reason);
      return "applied";
    },
    async markUnpublished(a) {
      const d = cur(a.siteId, a.articleId);
      if (!d || d.status === "publishing" || d.live?.state !== "live") return false;
      d.live = { ...d.live, state: "unpublished", unpublishedAt: a.now }; d.status = "draft"; clearApproval(d); d.updatedAt = a.now; hist(d, "unpublished", a.now, a.by);
      return true;
    },
    async listDue(s, now, limit) { return structuredClone([...states.values()].filter((d) => d.siteId === s && d.status === "scheduled" && d.publishAt && d.publishAt <= now).sort((x, y) => x.publishAt!.getTime() - y.publishAt!.getTime()).slice(0, limit)); },
    async listStalePublishing(s, before, limit) { return structuredClone([...states.values()].filter((d) => d.siteId === s && d.status === "publishing" && d.updatedAt < before).sort((x, y) => x.updatedAt.getTime() - y.updatedAt.getTime()).slice(0, limit)); },
    async listByStatus(s, status, limit) { return structuredClone([...states.values()].filter((d) => d.siteId === s && d.status === status).slice(0, limit)); },
  };
  const imageStore: PubImageStore = {
    async insert(doc) { images.set(doc._id, structuredClone(doc)); },
    async get(s, id) { const i = images.get(id); return i && i.siteId === s ? structuredClone(i) : null; },
  };
  const snapshotStore: PubSnapshotStore = {
    async insert(doc) {
      if (flags.failSnapshotInsertOnce) { flags.failSnapshotInsertOnce = false; throw new Error("database blip"); }
      if (snapshots.has(doc._id) || [...snapshots.values()].some((x) => x.articleId === doc.articleId && x.version === doc.version)) return "duplicate";
      snapshots.set(doc._id, structuredClone(doc));
      return "inserted";
    },
    async get(s, id) { const x = snapshots.get(id); return x && x.siteId === s ? structuredClone(x) : null; },
    async listForArticle(s, a, n) { return structuredClone([...snapshots.values()].filter((x) => x.siteId === s && x.articleId === a).sort((p, q) => q.version - p.version).slice(0, n)); },
  };
  const postStore: PubPostStore = {
    async getBySlug(s, slug) { return structuredClone(posts.get(postKey(s, slug)) ?? null); },
    async getByArticle(s, a) { return structuredClone([...posts.values()].find((p) => p.siteId === s && p.articleId === a) ?? null); },
    async upsertLive(doc) {
      const existing = posts.get(doc._id);
      if (existing && existing.articleId !== doc.articleId) return "slug_taken";
      if ([...posts.values()].some((p) => p.articleId === doc.articleId && p._id !== doc._id)) return "slug_taken";
      posts.set(doc._id, structuredClone(doc));
      return "ok";
    },
    async setGone(s, a, now) { if (flags.failSetGoneOnce) { flags.failSetGoneOnce = false; throw new Error("database blip"); } const p = [...posts.values()].find((x) => x.siteId === s && x.articleId === a && x.state === "live"); if (!p) return false; p.state = "gone"; p.goneAt = now; return true; },
    async listLive(s, limit, cursor) {
      return structuredClone([...posts.values()].filter((p) => p.siteId === s && p.state === "live").sort((x, y) => y.publishedAt.getTime() - x.publishedAt.getTime() || (x.slug < y.slug ? 1 : -1))
        .filter((p) => !cursor || p.publishedAt < cursor.publishedAt || (p.publishedAt.getTime() === cursor.publishedAt.getTime() && p.slug < cursor.slug)).slice(0, limit));
    },
    async listAllLive(s, cap) { return postStore.listLive(s, cap, null); },
  };
  const settings: PubSettingsStore = { async isPaused() { return flags.paused; }, async setPaused(_s, p) { flags.paused = p; } };
  const freezer: SlugFreezer = { async freeze(_s, a, slug) { flags.freezeCalls.push(`${a}:${slug}`); return flags.slugFreezeOk; } };
  return { states, images, snapshots, posts, flags, stateStore, imageStore, snapshotStore, postStore, settings, freezer, clock };
}

/**
 * A complete Engine 4 test world: a real Engine 2/3 record set produced by Engine 3's own pipeline (stand-in drafter),
 * Engine 4's in-memory stores, a scripted link checker and a movable clock. Engine 3's code is used here (in tests only)
 * so a change in what Engine 3 writes breaks THIS test instead of production.
 */
export async function makePubHarness(opts: { linkProblems?: string[] } = {}) {
  const e3 = makeHarness({ drafter: standinDrafter });
  const prep = () => runSeoPrepare(e3.factory, e3.step, { articleId: e3.articleId, mode: "auto", runKey: `k${Math.random()}` }, e3.config);
  const first = await prep();
  if (first.outcome !== "ready") throw new Error(`fixture: Engine 3 did not produce a ready packet (${JSON.stringify(first)})`);

  const clock = { now: new Date("2026-12-17T04:30:00Z") };
  const m = memoryPubStores(clock);
  const articleId = e3.articleId;
  const linkState = { problems: opts.linkProblems ?? [], checked: [] as string[][] };

  const source: PublishSource & { e3: typeof e3 } = {
    e3,
    async getArticle(id) { return e3.source.data.article._id === id ? structuredClone(e3.source.data.article) : null; },
    async getRevision(id, n) { return e3.source.getRevision(id, n); },
    async getSeoState(id) { return structuredClone(e3.states.get(`${SITE}:${id}`) ?? null); },
    async getPacket(id) { return structuredClone(e3.packets.find((p) => p._id === id) ?? null); },
    async listDrafted() { return [{ articleId, currentRevision: e3.source.data.article.currentRevision }]; },
  };
  const links: LinkChecker = { async check(urls) { linkState.checked.push(urls); return urls.map((u) => ({ url: u, ok: !linkState.problems.includes(u), ...(linkState.problems.includes(u) ? { reason: "HTTP 404" } : {}) })); } };
  const config = loadPubConfig();
  const deps: PublishDeps = { source, states: m.stateStore, images: m.imageStore, snapshots: m.snapshotStore, posts: m.postStore, settings: m.settings, slugFreezer: m.freezer, links, config, cloudName: "democloud", now: () => clock.now };

  const steps: string[] = [];
  /** Like Inngest: each step result is saved as JSON, so a Date or a function would not survive. */
  const step: PublishStepApi = { async run(name, fn) { steps.push(name); const r = await fn(); return r === undefined ? r : JSON.parse(JSON.stringify(r)); } };
  let n = 0;
  const newImage = async (over: Partial<PubImageDoc> = {}): Promise<PubImageDoc> => {
    const doc: PubImageDoc = { _id: `img_00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`, siteId: SITE, articleId, publicId: `blog/img_${n}`, version: 1700000000 + n, width: 1600, height: 900, bytes: 200_000, format: "jpg", createdAt: clock.now, ...over };
    await m.imageStore.insert(doc);
    return doc;
  };
  /** Upload (as the upload route does it) and confirm the alt text. */
  const attachImage = async (over: Partial<PubImageDoc> = {}, alt = "A laptop showing a simple sales pipeline spreadsheet.") => {
    await m.stateStore.ensure(SITE, articleId, clock.now);
    const img = await newImage(over);
    await m.stateStore.setImage({ siteId: SITE, articleId, imageId: img._id, alt, now: clock.now, by: "admin" });
    await m.stateStore.setAlt({ siteId: SITE, articleId, text: alt, confirmed: true, now: clock.now, by: "admin" });
    return img;
  };
  /** Article edited by a person, and Engine 3 prepares the new revision. */
  const editAndReprepare = async () => { e3.source.edit(); const r = await prep(); if (r.outcome !== "ready") throw new Error("reprepare failed"); };

  return { ...m, e3, source, deps, step, steps, links, linkState, config, articleId, clock, newImage, attachImage, editAndReprepare, prep };
}
export type PubHarness = Awaited<ReturnType<typeof makePubHarness>>;
