import { describe, expect, it } from "vitest";
import { standinDrafter } from "@/engines/seo/draft/standin";
import { saveSeoOverrides } from "@/engines/seo/edit";
import { runSeoPrepare } from "@/engines/seo/run";
import { makeHarness, SITE, type Harness } from "../helpers/seo-memory";

async function prepared() {
  const h = makeHarness({ drafter: standinDrafter });
  await runSeoPrepare(h.factory, h.step, { articleId: h.articleId, mode: "auto", runKey: "e1" }, h.config);
  return h;
}
const save = (h: Harness, changes: Parameters<typeof saveSeoOverrides>[1]["changes"]) => saveSeoOverrides(h.deps, { articleId: h.articleId, changes });
const state = (h: Harness) => h.states.get(`${SITE}:${h.articleId}`);

describe("saveSeoOverrides (no model)", () => {
  it("saves your title and slug as a new human packet and points the state at it", async () => {
    const h = await prepared();
    const r = await save(h, { titleTag: "Sales Pipeline Template Guide for SMEs", slug: "pipeline-template-smes" });
    expect(r).toMatchObject({ ok: true, changed: true });
    expect(h.packets).toHaveLength(2);
    const p = h.packets[1]!;
    expect(p).toMatchObject({ source: "human", seoRevision: 2, titleTag: "Sales Pipeline Template Guide for SMEs", slug: "pipeline-template-smes", canonicalUrl: "https://nafrok.com/blog/pipeline-template-smes" });
    expect(p.models).toEqual([]);
    expect(state(h)).toMatchObject({ status: "ready", currentPacketId: p._id });
    expect([...h.slugRows.keys()]).toEqual([`${SITE}:pipeline-template-smes`]);
    expect(h.overrides.map((o) => o.field).sort()).toEqual(["slug", "titleTag"]);
  });

  it("refuses a bad slug or an unknown tag and changes nothing", async () => {
    const h = await prepared();
    const before = JSON.stringify([h.packets, h.overrides, [...h.slugRows.values()]]);
    const bad = await save(h, { slug: "Bad Slug!" });
    expect(bad).toMatchObject({ ok: false });
    const tag = await save(h, { tags: ["not-a-tag"] });
    expect(tag).toMatchObject({ ok: false });
    expect(JSON.stringify([h.packets, h.overrides, [...h.slugRows.values()]])).toBe(before);
    expect(state(h)?.status).toBe("ready");
  });

  it("refuses a slug that another article holds", async () => {
    const h = await prepared();
    h.slugRows.set(`${SITE}:taken-one`, { _id: `${SITE}:taken-one`, siteId: SITE, slug: "taken-one", articleId: "art_00000000-0000-4000-8000-0000000000ff", active: true, state: "reserved", createdAt: h.deps.now() });
    const r = await save(h, { slug: "taken-one" });
    expect(r).toMatchObject({ ok: false });
    expect(h.packets).toHaveLength(1);
  });

  it("blank removes an override and the generated value returns", async () => {
    const h = await prepared();
    const original = h.packets[0]!.slug;
    await save(h, { slug: "temporary-slug" });
    const r = await save(h, { slug: "" });
    expect(r).toMatchObject({ ok: true, changed: true });
    expect(h.packets.at(-1)!.slug).toBe(original);
    expect(h.overrides).toHaveLength(0);
    expect([...h.slugRows.keys()]).toEqual([`${SITE}:${original}`]);
  });

  it("saving the same values again does nothing", async () => {
    const h = await prepared();
    await save(h, { titleTag: "Sales Pipeline Template Guide for SMEs" });
    const again = await save(h, { titleTag: "Sales Pipeline Template Guide for SMEs" });
    expect(again).toMatchObject({ ok: true, changed: false });
    expect(h.packets).toHaveLength(2);
  });

  it("a short title you chose only warns, and still saves", async () => {
    const h = await prepared();
    const r = await save(h, { titleTag: "Pipeline" });
    expect(r).toMatchObject({ ok: true });
    if (r.ok) expect(r.warnings.join(" ")).toMatch(/Your title/);
  });

  it("keyword and category overrides re-run the analysis, and survive a new revision", async () => {
    const h = await prepared();
    await save(h, { primaryKeyword: "deal tracker", category: "erp", tags: ["erp", "billing"] });
    const p = h.packets.at(-1)!;
    expect(p).toMatchObject({ category: "erp", tags: ["erp", "billing"], keywords: { primary: "deal tracker" } });
    h.source.edit();
    await runSeoPrepare(h.factory, h.step, { articleId: h.articleId, mode: "auto", runKey: "e2" }, h.config);
    const next = h.packets.at(-1)!;
    expect(next).toMatchObject({ articleRevision: 2, category: "erp", keywords: { primary: "deal tracker" }, source: "engine3" });
  });

  it("will not save while a run holds the article, and releases its own claim after a failure", async () => {
    const h = await prepared();
    h.states.get(`${SITE}:${h.articleId}`)!.status = "preparing";
    h.states.get(`${SITE}:${h.articleId}`)!.runId = "someone-else";
    h.states.get(`${SITE}:${h.articleId}`)!.updatedAt = h.deps.now();
    const busy = await save(h, { titleTag: "Sales Pipeline Template Guide for SMEs" });
    expect(busy).toMatchObject({ ok: false });
    expect(h.packets).toHaveLength(1);
  });

  it("asks you to prepare SEO first when there is no packet", async () => {
    const h = makeHarness({ drafter: standinDrafter });
    const r = await save(h, { titleTag: "Sales Pipeline Template Guide for SMEs" });
    expect(r).toMatchObject({ ok: false });
  });

  it("rejects unknown fields and oversized values", async () => {
    const h = await prepared();
    expect(await save(h, { bogus: "x" } as never)).toMatchObject({ ok: false });
    expect(await save(h, { titleTag: "x".repeat(2000) })).toMatchObject({ ok: false });
  });

  it("never touches the article", async () => {
    const h = await prepared();
    const before = JSON.stringify(h.source.data);
    await save(h, { titleTag: "Sales Pipeline Template Guide for SMEs" });
    expect(JSON.stringify(h.source.data)).toBe(before);
  });
});

describe("saveSeoOverrides: safety after review", () => {
  it("removing an override after a regenerate brings back the MODEL's value, not your old one", async () => {
    const h = await prepared();
    const generated = h.packets[0]!.titleTag;
    await save(h, { titleTag: "Sales Pipeline Template Guide for SMEs" });
    await runSeoPrepare(h.factory, h.step, { articleId: h.articleId, mode: "manual", runKey: "g2", salt: "again" }, h.config);
    expect(h.packets.at(-1)!.titleTag).toBe("Sales Pipeline Template Guide for SMEs");
    await save(h, { titleTag: "" });
    expect(h.packets.at(-1)!.titleTag).toBe(generated);
    expect(h.overrides.find((o) => o.field === "titleTag")).toBeUndefined();
  });

  it("a failed insert puts the slug, the overrides and the state back", async () => {
    const h = await prepared();
    const slugBefore = h.packets[0]!.slug;
    const real = h.deps.packets.insert;
    h.deps.packets.insert = async () => "duplicate";
    const r = await save(h, { slug: "another-slug", titleTag: "Sales Pipeline Template Guide for SMEs" });
    h.deps.packets.insert = real;
    expect(r).toMatchObject({ ok: false });
    expect([...h.slugRows.values()].filter((s) => s.active).map((s) => s.slug)).toEqual([slugBefore]);
    expect(h.overrides).toHaveLength(0);
    expect(state(h)).toMatchObject({ status: "ready", currentPacketId: h.packets[0]!._id });
    expect(state(h)?.runId).toBeUndefined();
  });

  it("an unexpected error releases the claim and keeps the previous packet current", async () => {
    const h = await prepared();
    h.deps.packets.insert = async () => { throw new Error("db down"); };
    await expect(save(h, { slug: "another-slug" })).rejects.toThrow("db down");
    expect(state(h)).toMatchObject({ status: "ready", currentPacketId: h.packets[0]!._id });
    expect([...h.slugRows.values()].filter((s) => s.active).map((s) => s.slug)).toEqual([h.packets[0]!.slug]);
  });

  it("does not turn a held or failed article into a ready one", async () => {
    const h = await prepared();
    h.states.get(`${SITE}:${h.articleId}`)!.status = "held";
    const r = await save(h, { titleTag: "Sales Pipeline Template Guide for SMEs" });
    expect(r).toMatchObject({ ok: false });
    expect(state(h)?.status).toBe("held");
  });

  it("an empty list of related links means 'none', and is kept", async () => {
    const h = await prepared();
    await save(h, { relatedLinks: [] });
    expect(h.packets.at(-1)!.relatedLinks).toEqual([]);
    expect(h.overrides.find((o) => o.field === "relatedLinks")?.value).toEqual([]);
  });
});
