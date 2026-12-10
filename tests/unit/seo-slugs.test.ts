import { describe, expect, it } from "vitest";
import type { SeoSlugStore } from "@/engines/seo/ports";
import { reserveSlug, slugKey } from "@/engines/seo/slugs";
import { MongoSeoSlugStore } from "@/lib/db/seo-slugs";
import type { SeoSlugDoc } from "@/schemas/seo/store";

const NOW = new Date("2026-12-09T00:00:00Z");
const A = "art_00000000-0000-4000-8000-00000000000a";
const B = "art_00000000-0000-4000-8000-00000000000b";

/** Emulates the database: unique _id, and at most one active row per article. */
function fakeStore(crashAfter?: number): SeoSlugStore & { rows: Map<string, SeoSlugDoc> } {
  const rows = new Map<string, SeoSlugDoc>();
  let ops = 0;
  const tick = () => {
    if (crashAfter !== undefined && ++ops > crashAfter) throw new Error("crash");
  };
  return {
    rows,
    async get(s, slug) { return rows.get(slugKey(s, slug)) ?? null; },
    async getActive(s, a) { return [...rows.values()].find((r) => r.siteId === s && r.articleId === a && r.active) ?? null; },
    async listForArticle(s, a) { return [...rows.values()].filter((r) => r.siteId === s && r.articleId === a); },
    async insert(d) { tick(); if (rows.has(d._id)) return "duplicate"; rows.set(d._id, { ...d }); return "inserted"; },
    async setActive(s, slug, active) {
      tick();
      const r = rows.get(slugKey(s, slug));
      if (!r) return false;
      if (active && [...rows.values()].some((x) => x.articleId === r.articleId && x.active && x !== r)) return false;
      r.active = active;
      return true;
    },
    async remove(s, slug) { tick(); const r = rows.get(slugKey(s, slug)); if (r && r.state === "reserved" && !r.active) rows.delete(slugKey(s, slug)); },
  };
}
const args = (articleId: string, slug: string) => ({ siteId: "nafrok", articleId, slug, now: NOW });

describe("reserveSlug", () => {
  it("claims a free slug and is a no-op the second time", async () => {
    const s = fakeStore();
    expect(await reserveSlug(s, args(A, "one"))).toEqual({ ok: true, slug: "one", changed: true });
    expect(await reserveSlug(s, args(A, "one"))).toEqual({ ok: true, slug: "one", changed: false });
    expect(s.rows.get("nafrok:one")).toMatchObject({ active: true, state: "reserved" });
  });
  it("refuses a slug another article holds, never suffixing it", async () => {
    const s = fakeStore();
    await reserveSlug(s, args(A, "one"));
    expect(await reserveSlug(s, args(B, "one"))).toEqual({ ok: false, reason: "taken" });
    expect(s.rows.size).toBe(1);
  });
  it("moves an article to a new slug and drops the old reservation", async () => {
    const s = fakeStore();
    await reserveSlug(s, args(A, "one"));
    await reserveSlug(s, args(A, "two"));
    expect([...s.rows.keys()]).toEqual(["nafrok:two"]);
    expect(await reserveSlug(s, args(B, "one"))).toMatchObject({ ok: true });
  });
  it("never moves a frozen slug, and keeps it for redirects", async () => {
    const s = fakeStore();
    await reserveSlug(s, args(A, "one"));
    s.rows.get("nafrok:one")!.state = "frozen";
    expect(await reserveSlug(s, args(A, "two"))).toEqual({ ok: false, reason: "frozen" });
    expect(s.rows.has("nafrok:two")).toBe(false);
    expect(await reserveSlug(s, args(A, "one"))).toMatchObject({ ok: true, changed: false });
  });
  it("another article cannot take a frozen slug, even after it was moved off", async () => {
    const s = fakeStore();
    await reserveSlug(s, args(A, "one"));
    s.rows.get("nafrok:one")!.state = "frozen";
    s.rows.get("nafrok:one")!.active = false;
    expect(await reserveSlug(s, args(B, "one"))).toEqual({ ok: false, reason: "taken" });
  });
  it("recovers when it crashed at any step and is run again", async () => {
    for (let crash = 0; crash < 5; crash++) {
      const s = fakeStore();
      await reserveSlug(s, args(A, "one"));
      const broken = fakeStore(crash);
      for (const [k, v] of s.rows) broken.rows.set(k, { ...v });
      await reserveSlug(broken, args(A, "two")).catch(() => undefined);
      const healed = fakeStore();
      for (const [k, v] of broken.rows) healed.rows.set(k, { ...v });
      expect(await reserveSlug(healed, args(A, "two"))).toMatchObject({ ok: true });
      expect((await healed.getActive("nafrok", A))?.slug).toBe("two");
      expect([...healed.rows.values()].filter((r) => r.active)).toHaveLength(1);
      expect(healed.rows.has("nafrok:one")).toBe(false);
    }
  });
  it("treats a lost insert race as taken", async () => {
    const s = fakeStore();
    const racing: SeoSlugStore = { ...s, get: (async (sid: string, slug: string) => (racing.insert === s.insert && !s.rows.size ? null : s.get(sid, slug))) as SeoSlugStore["get"] };
    const origInsert = s.insert;
    racing.insert = async (d) => {
      await origInsert({ ...d, articleId: B });
      return origInsert(d);
    };
    expect(await reserveSlug(racing, args(A, "one"))).toEqual({ ok: false, reason: "taken" });
  });
});

describe("MongoSeoSlugStore", () => {
  it("maps a duplicate key error to 'duplicate', rethrows others, and deletes only reserved inactive rows", async () => {
    const calls: unknown[] = [];
    let err: unknown = null;
    const col = {
      insertOne: async (d: unknown) => { if (err) throw err; calls.push(["insert", d]); },
      deleteOne: async (f: unknown) => { calls.push(["delete", f]); },
      updateOne: async (f: unknown, u: unknown) => { if (err) throw err; calls.push(["update", f, u]); return { matchedCount: 1 }; },
      findOne: async () => null,
      find: () => ({ toArray: async () => [] }),
    };
    const store = new MongoSeoSlugStore({ collection: () => col } as never);
    const doc = { _id: "nafrok:x", siteId: "nafrok", slug: "x", articleId: A, active: false, state: "reserved" as const, createdAt: NOW };
    expect(await store.insert(doc)).toBe("inserted");
    err = Object.assign(new Error("dup"), { code: 11000 });
    expect(await store.insert(doc)).toBe("duplicate");
    err = new Error("network");
    await expect(store.insert(doc)).rejects.toThrow("network");
    err = Object.assign(new Error("dup"), { code: 11000 });
    expect(await store.setActive("nafrok", "x", true)).toBe(false);
    err = null;
    expect(await store.setActive("nafrok", "x", true)).toBe(true);
    await store.remove("nafrok", "x");
    expect(calls.at(-1)).toEqual(["delete", { _id: "nafrok:x", siteId: "nafrok", state: "reserved", active: false }]);
  });
});

describe("reserveSlug races", () => {
  it("reports a conflict instead of a false success when the switch is refused", async () => {
    const s = fakeStore();
    await reserveSlug(s, args(A, "one"));
    const refusing: SeoSlugStore = { ...s, setActive: async (sid, slug, active) => (active && slug === "two" ? false : s.setActive(sid, slug, active)) };
    expect(await reserveSlug(refusing, args(A, "two"))).toEqual({ ok: false, reason: "conflict" });
  });
});
