/* eslint-disable @typescript-eslint/no-explicit-any -- tests build deliberately partial records */
import { describe, expect, it } from "vitest";
import { approveArticle, reviewArticle, scheduleArticle, unpublishArticle, withdrawApproval, cancelSchedule } from "@/engines/publish/review";
import { runPublish } from "@/engines/publish/publish";
import { findDuePublishes } from "@/engines/publish/sweep";
import { makePubHarness, SITE, type PubHarness } from "../helpers/pub-memory";

const ack = [
  { id: "A1", reason: "stand-in test article" },
  { id: "A2", reason: "logo comes later" },
];
const approve = (h: PubHarness, over: Partial<Parameters<typeof approveArticle>[1]> = {}) =>
  approveArticle(h.deps, { articleId: h.articleId, by: "admin", bylineConfirmed: true, acknowledgements: ack, ...over });
const publish = (h: PubHarness, mode: "now" | "scheduled" = "now", runKey = "k1") => runPublish(async () => h.deps, h.step, { articleId: h.articleId, mode, runKey });
const pubState = (h: PubHarness) => h.states.get(`${SITE}:${h.articleId}`)!;

async function approved(opts?: Parameters<typeof makePubHarness>[0]) {
  const h = await makePubHarness(opts);
  await h.attachImage();
  const r = await approve(h);
  if (!r.ok) throw new Error(`fixture approval failed: ${r.detail}`);
  return h;
}

describe("review and approval", () => {
  it("a fresh article is blocked until it has an image and confirmed alt text", async () => {
    const h = await makePubHarness();
    await h.stateStore.ensure(SITE, h.articleId, h.clock.now);
    const { gate } = await reviewArticle(h.deps, h.articleId, { bylineConfirmed: true, checkLinks: false });
    expect(gate.hardOk).toBe(false);
    expect(gate.checks.find((c) => c.id === "P6")?.ok).toBe(false);
    expect(gate.checks.find((c) => c.id === "P7")?.ok).toBe(false);
    const r = await approve(h);
    expect(r).toMatchObject({ ok: false, reason: "gate" });
  });

  it("approves a complete article and stores a fingerprint, the packet and the revision", async () => {
    const h = await approved();
    const s = pubState(h);
    expect(s.status).toBe("approved");
    expect(s.approval).toMatchObject({ by: "admin", articleRevision: 1, bylineConfirmed: true });
    expect(s.approval!.contentHash).toMatch(/^[0-9a-f]{64}$/);
    expect(s.approval!.acknowledged.map((a) => a.id).sort()).toEqual(["A1", "A2"]);
  });

  it("refuses to approve without the byline tick", async () => {
    const h = await makePubHarness();
    await h.attachImage();
    expect(await approve(h, { bylineConfirmed: false })).toMatchObject({ ok: false, reason: "gate" });
  });

  it("requires a typed reason for each warning", async () => {
    const h = await makePubHarness();
    await h.attachImage();
    expect(await approve(h, { acknowledgements: [] })).toMatchObject({ ok: false, reason: "ack_required" });
    expect(await approve(h, { acknowledgements: [{ id: "A1", reason: "ok" }, { id: "A2", reason: "ok" }] })).toMatchObject({ ok: false, reason: "reason_required" });
  });

  it("a dead internal link is a warning that must be acknowledged, not a silent pass", async () => {
    const h = await makePubHarness();
    await h.attachImage();
    const urls = (await reviewArticle(h.deps, h.articleId, { bylineConfirmed: true, checkLinks: true })).input;
    expect(urls).not.toBeNull();
    const checked = h.linkState.checked.flat();
    expect(checked.length).toBeGreaterThan(0);
    h.linkState.problems = [checked[0]!];
    expect(await approve(h)).toMatchObject({ ok: false, reason: "ack_required" });
    expect(await approve(h, { acknowledgements: [...ack, { id: "A3", reason: "page goes live tomorrow" }] })).toMatchObject({ ok: true });
  });

  it("a too-small image is refused by the gate", async () => {
    const h = await makePubHarness();
    await h.attachImage({ width: 800, height: 400 });
    expect(await approve(h)).toMatchObject({ ok: false, reason: "gate" });
  });

  it("changing the alt text or uploading a new image cancels the approval", async () => {
    const h = await approved();
    await h.stateStore.setAlt({ siteId: SITE, articleId: h.articleId, text: "A different description of the image.", confirmed: true, now: h.clock.now, by: "admin" });
    expect(pubState(h).status).toBe("draft");
    expect(pubState(h).approval).toBeUndefined();
    const h2 = await approved();
    await h2.attachImage();
    expect(pubState(h2).approval).toBeUndefined();
  });

  it("withdraw removes the approval", async () => {
    const h = await approved();
    expect(await withdrawApproval(h.deps, { articleId: h.articleId, by: "admin" })).toEqual({ ok: true });
    expect(pubState(h).status).toBe("draft");
    expect(await withdrawApproval(h.deps, { articleId: h.articleId, by: "admin" })).toMatchObject({ ok: false });
  });
});

describe("publishing", () => {
  it("publishes an approved article: snapshot, live post, frozen slug, dates, version 1", async () => {
    const h = await approved();
    const out = await publish(h);
    expect(out).toMatchObject({ outcome: "published", version: 1, first: true });
    const s = pubState(h);
    expect(s.status).toBe("draft");
    expect(s.approval).toBeUndefined();
    expect(s.live).toMatchObject({ state: "live", version: 1, articleRevision: 1 });
    const post = [...h.posts.values()][0]!;
    expect(post).toMatchObject({ state: "live", version: 1, articleId: h.articleId });
    const snap = [...h.snapshots.values()][0]!;
    expect(snap.content.dates).not.toBeNull();
    expect(snap.content.dates!.publishedAt).toMatch(/\+05:30$/);
    expect(h.flags.freezeCalls).toEqual([`${h.articleId}:${post.slug}`]);
  });

  it("goes live only with the approved content: the final JSON-LD has image, dates and sameAs", async () => {
    const h = await approved();
    await publish(h);
    const snap = [...h.snapshots.values()][0]!.content;
    const blog = snap.jsonLd.find((b) => b["@type"] === "BlogPosting") as Record<string, any>;
    expect(blog.image).toHaveLength(3);
    expect(blog.datePublished).toBe(snap.dates!.publishedAt);
    expect(blog.dateModified).toBe(snap.dates!.modifiedAt);
    expect(blog.author.sameAs).toContain("https://github.com/ahkhan-nafrok");
    expect(snap.head.tags.some((t) => t.tag === "meta" && t.attrs.property === "article:published_time")).toBe(true);
  });

  it("is refused when nothing was approved", async () => {
    const h = await makePubHarness();
    await h.attachImage();
    expect(await publish(h)).toMatchObject({ outcome: "skipped", reason: "not_publishable" });
    expect(h.posts.size).toBe(0);
  });

  it("holds the post, and publishes nothing, when the article is edited after approval", async () => {
    const h = await approved();
    await h.editAndReprepare();
    const out = await publish(h);
    expect(out).toMatchObject({ outcome: "held" });
    expect(h.posts.size).toBe(0);
    expect(pubState(h).status).toBe("held");
    expect(pubState(h).failure?.kind).toMatch(/gate_failed|approval_stale/);
  });

  it("holds the post when the SEO packet changed but the article did not", async () => {
    const h = await approved();
    // A new packet for the same revision (Engine 3 regenerate): different title tag.
    const latest = h.e3.packets[h.e3.packets.length - 1]!;
    const changed = { ...structuredClone(latest), _id: "seo_00000000-0000-4000-8000-0000000000ff", seoRevision: latest.seoRevision + 1, titleTag: `${latest.titleTag} (new)` };
    h.e3.packets.push(changed);
    h.e3.states.get(`${SITE}:${h.articleId}`)!.currentPacketId = changed._id;
    const out = await publish(h);
    expect(out).toMatchObject({ outcome: "held", kind: "approval_stale" });
    expect(h.posts.size).toBe(0);
  });

  it("re-checks the hard gate at publish even when the fingerprint still matches", async () => {
    const h = await approved();
    // A packet record that stops passing its own checks without any public text changing (so the fingerprint is unchanged).
    h.e3.packets[h.e3.packets.length - 1]!.checks.passed = false;
    expect(await publish(h)).toMatchObject({ outcome: "held", kind: "gate_failed" });
    expect(h.posts.size).toBe(0);
  });

  it("a repeated event after success changes nothing", async () => {
    const h = await approved();
    await publish(h, "now", "k1");
    const again = await publish(h, "now", "k2");
    expect(again).toMatchObject({ outcome: "skipped" });
    expect(h.snapshots.size).toBe(1);
    expect(pubState(h).live?.version).toBe(1);
  });

  it("a publish while paused does nothing and leaves the approval", async () => {
    const h = await approved();
    h.flags.paused = true;
    expect(await publish(h)).toMatchObject({ outcome: "skipped", reason: "paused" });
    expect(pubState(h).status).toBe("approved");
  });

  it("the master switch in the config stops publishing", async () => {
    const h = await approved();
    h.deps.config = { ...h.deps.config, limits: { ...h.deps.config.limits, enabled: false } };
    expect(await publish(h)).toMatchObject({ outcome: "skipped", reason: "disabled" });
  });

  it("another article cannot take a live slug", async () => {
    const h = await approved();
    const slug = h.e3.packets[h.e3.packets.length - 1]!.slug;
    h.posts.set(`${SITE}:${slug}`, { _id: `${SITE}:${slug}`, siteId: SITE, articleId: "art_99999999-9999-4999-8999-999999999999", slug, canonicalUrl: "https://nafrok.com/blog/x", state: "live", snapshotId: "s", version: 1, title: "t", description: "d", categoryId: "c", categoryName: "C", tags: [], cardImageUrl: "https://x.y/z", imageAlt: "a", readingMinutes: 1, publishedAt: h.clock.now, modifiedAt: h.clock.now });
    const r = await reviewArticle(h.deps, h.articleId, { bylineConfirmed: true, checkLinks: false });
    expect(r.gate.checks.find((c) => c.id === "P8")?.ok).toBe(false);
    expect(await publish(h)).toMatchObject({ outcome: "held" });
  });

  it("a failed slug freeze never blocks publishing", async () => {
    const h = await approved();
    h.flags.slugFreezeOk = false;
    expect(await publish(h)).toMatchObject({ outcome: "published" });
  });

  it("recovers from a crash after the snapshot was saved: the same snapshot is reused, no second version", async () => {
    const h = await approved();
    h.flags.failFinishOnce = true;
    await expect(publish(h, "now", "k1")).rejects.toThrow("database blip");
    expect(h.snapshots.size).toBe(1);
    expect(pubState(h).status).toBe("publishing");
    // The run died. After the lease, a later run takes over (a new runKey, like a sweeper retry).
    h.clock.now = new Date(h.clock.now.getTime() + 11 * 60_000);
    const out = await publish(h, "now", "k2");
    expect(out).toMatchObject({ outcome: "published", version: 1, reused: true });
    expect(h.snapshots.size).toBe(1);
    expect(pubState(h).live?.version).toBe(1);
    expect(pubState(h).crashes).toBeUndefined();
  });

  it("a run that keeps dying ends as held, not in a loop", async () => {
    const h = await approved();
    for (let i = 0; i < 3; i++) {
      h.flags.failFinishOnce = true;
      await expect(publish(h, "now", `k${i}`)).rejects.toThrow();
      h.clock.now = new Date(h.clock.now.getTime() + 11 * 60_000);
    }
    expect(await publish(h, "now", "k9")).toMatchObject({ outcome: "skipped" });
    expect(pubState(h).status).toBe("held");
    expect(pubState(h).failure?.kind).toBe("crashed");
  });

  it("an update keeps the address and datePublished, raises the version and moves dateModified", async () => {
    const h = await approved();
    await publish(h);
    const v1 = [...h.snapshots.values()][0]!;
    h.clock.now = new Date(h.clock.now.getTime() + 3 * 86_400_000);
    await h.editAndReprepare();
    // The image and its confirmed alt text carry over to the new revision; the person reviews and approves again.
    expect((await approve(h)).ok).toBe(true);
    expect(await publish(h, "now", "update")).toMatchObject({ outcome: "published", version: 2, first: false });
    const v2 = h.snapshots.get(`pst_${h.articleId}_2`)!;
    expect(h.snapshots.size).toBe(2);
    expect(v2.content.slug).toBe(v1.content.slug);
    expect(v2.content.dates!.publishedAt).toBe(v1.content.dates!.publishedAt);
    expect(v2.content.dates!.modifiedAt).not.toBe(v1.content.dates!.modifiedAt);
    expect(v2.contentHash).not.toBe(v1.contentHash);
    expect(v1.content.bodyMarkdown).not.toBe(v2.content.bodyMarkdown); // the old version is kept as it was
    expect([...h.posts.values()]).toHaveLength(1);
    expect(pubState(h).live).toMatchObject({ version: 2, articleRevision: 2 });
  });

  it("publishing the same content again is refused as nothing changed", async () => {
    const h = await approved();
    await publish(h);
    expect((await approve(h)).ok).toBe(true);
    expect(await publish(h, "now", "dup")).toMatchObject({ outcome: "held", kind: "nothing_changed" });
    expect(h.snapshots.size).toBe(1);
  });
});

describe("recovering from a hold", () => {
  it("a leftover snapshot from a held run never blocks the next publish (the next free version is used)", async () => {
    const h = await approved();
    const slug = h.e3.packets[h.e3.packets.length - 1]!.slug;
    const foreign = { _id: `${SITE}:${slug}`, siteId: SITE, articleId: "art_99999999-9999-4999-8999-999999999999", slug, canonicalUrl: "https://nafrok.com/blog/x", state: "live" as const, snapshotId: "s", version: 1, title: "t", description: "d", categoryId: "c", categoryName: "C", tags: [], cardImageUrl: "https://x.y/z", imageAlt: "a", readingMinutes: 1, publishedAt: h.clock.now, modifiedAt: h.clock.now };
    // The gate sees the slug as free at review time, then another article takes it just before the write.
    const realGet = h.deps.posts.getBySlug;
    let first = true;
    h.deps.posts.getBySlug = async (s, sl) => { if (first) { first = false; return null; } return realGet(s, sl); };
    h.posts.set(foreign._id, foreign);
    expect(await publish(h, "now", "k1")).toMatchObject({ outcome: "held", kind: "slug_taken" });
    expect(h.snapshots.size).toBe(1); // the orphan v1
    h.posts.delete(foreign._id); // the conflict is resolved
    await h.stateStore.setAlt({ siteId: SITE, articleId: h.articleId, text: "A changed description of the picture.", confirmed: true, now: h.clock.now, by: "admin" });
    expect((await approve(h)).ok).toBe(true); // approving again from the held state
    expect(await publish(h, "now", "k2")).toMatchObject({ outcome: "published", version: 2 });
    expect(h.snapshots.size).toBe(2);
    expect(pubState(h).live?.version).toBe(2);
  });

  it("a held post can be approved again or withdrawn", async () => {
    const h = await approved();
    await h.editAndReprepare();
    await publish(h);
    expect(pubState(h).status).toBe("held");
    expect(await withdrawApproval(h.deps, { articleId: h.articleId, by: "admin" })).toEqual({ ok: true });
    expect(pubState(h).status).toBe("draft");
    // approve again from held, with the new revision
    await publish(h).catch(() => undefined);
    expect((await approve(h)).ok).toBe(true);
    expect(await publish(h, "now", "after")).toMatchObject({ outcome: "published" });
  });

  it("a paused hold can be resumed by approving again", async () => {
    const h = await approved();
    const realPaused = h.deps.settings.isPaused;
    let calls = 0;
    h.deps.settings.isPaused = async () => { calls++; return calls === 2; }; // not paused at the claim, paused just after it
    expect(await publish(h)).toMatchObject({ outcome: "held", kind: "paused" });
    h.deps.settings.isPaused = realPaused;
    expect((await approve(h)).ok).toBe(true);
    expect(await publish(h, "now", "resumed")).toMatchObject({ outcome: "published" });
  });

  it("a packet whose canonical address does not match its slug is refused", async () => {
    const h = await makePubHarness();
    const p = h.e3.packets[h.e3.packets.length - 1]!;
    p.canonicalUrl = "https://nafrok.com/blog/some-other-address";
    p.openGraph.url = p.canonicalUrl;
    await h.attachImage();
    const { gate } = await reviewArticle(h.deps, h.articleId, { bylineConfirmed: true, checkLinks: false });
    expect(gate.checks.find((c) => c.id === "P9")).toMatchObject({ ok: false });
    expect(gate.checks.find((c) => c.id === "P9")!.message).toMatch(/not the post address/);
  });

  it("a take-down that failed half way can be finished by pressing again", async () => {
    const h = await approved();
    await publish(h);
    h.flags.failSetGoneOnce = true;
    await expect(unpublishArticle(h.deps, { articleId: h.articleId, by: "admin" })).rejects.toThrow("database blip");
    expect(pubState(h).live?.state).toBe("unpublished");
    expect([...h.posts.values()][0]!.state).toBe("live"); // still served
    expect(await unpublishArticle(h.deps, { articleId: h.articleId, by: "admin" })).toEqual({ ok: true });
    expect([...h.posts.values()][0]!.state).toBe("gone");
  });

  it("the sweeper lists dead runs before due posts", async () => {
    const h = await approved();
    h.flags.failFinishOnce = true;
    await expect(publish(h)).rejects.toThrow();
    h.clock.now = new Date(h.clock.now.getTime() + 11 * 60_000);
    const due = await findDuePublishes(h.deps);
    expect(due.items[0]).toMatchObject({ mode: "now" });
  });
});

describe("scheduling and the sweeper", () => {
  it("schedules, finds the post when due, publishes it in scheduled mode", async () => {
    const h = await approved();
    const at = new Date(h.clock.now.getTime() + 3_600_000);
    expect(await scheduleArticle(h.deps, { articleId: h.articleId, by: "admin", publishAt: at })).toEqual({ ok: true });
    expect(pubState(h).status).toBe("scheduled");
    expect((await findDuePublishes(h.deps)).items).toEqual([]);
    expect(await publish(h, "scheduled")).toMatchObject({ outcome: "skipped", reason: "busy_or_not_due" });
    h.clock.now = new Date(at.getTime() + 60_000);
    const due = await findDuePublishes(h.deps);
    expect(due.items).toHaveLength(1);
    expect(due.items[0]).toMatchObject({ articleId: h.articleId, mode: "scheduled" });
    expect(await publish(h, "scheduled")).toMatchObject({ outcome: "published" });
  });

  it("rejects a time that is too soon or too far", async () => {
    const h = await approved();
    expect(await scheduleArticle(h.deps, { articleId: h.articleId, by: "a", publishAt: new Date(h.clock.now.getTime() + 30_000) })).toEqual({ ok: false, reason: "too_soon" });
    expect(await scheduleArticle(h.deps, { articleId: h.articleId, by: "a", publishAt: new Date(h.clock.now.getTime() + 400 * 86_400_000) })).toEqual({ ok: false, reason: "too_far" });
  });

  it("a scheduled post whose article changed is held when due, never published", async () => {
    const h = await approved();
    const at = new Date(h.clock.now.getTime() + 3_600_000);
    await scheduleArticle(h.deps, { articleId: h.articleId, by: "admin", publishAt: at });
    await h.editAndReprepare();
    h.clock.now = new Date(at.getTime() + 60_000);
    expect(await publish(h, "scheduled")).toMatchObject({ outcome: "held" });
    expect(h.posts.size).toBe(0);
  });

  it("cancelling a schedule returns to approved", async () => {
    const h = await approved();
    await scheduleArticle(h.deps, { articleId: h.articleId, by: "admin", publishAt: new Date(h.clock.now.getTime() + 3_600_000) });
    expect(await cancelSchedule(h.deps, { articleId: h.articleId, by: "admin" })).toEqual({ ok: true });
    expect(pubState(h).status).toBe("approved");
    expect(pubState(h).publishAt).toBeUndefined();
  });

  it("the sweeper asks for nothing while paused", async () => {
    const h = await approved();
    await scheduleArticle(h.deps, { articleId: h.articleId, by: "admin", publishAt: new Date(h.clock.now.getTime() + 3_600_000) });
    h.clock.now = new Date(h.clock.now.getTime() + 2 * 3_600_000);
    h.flags.paused = true;
    expect(await findDuePublishes(h.deps)).toEqual({ skipped: "paused", items: [] });
  });

  it("the sweeper re-requests a publish run that died", async () => {
    const h = await approved();
    h.flags.failFinishOnce = true;
    await expect(publish(h)).rejects.toThrow();
    expect((await findDuePublishes(h.deps)).items).toEqual([]);
    h.clock.now = new Date(h.clock.now.getTime() + 11 * 60_000);
    expect((await findDuePublishes(h.deps)).items).toMatchObject([{ articleId: h.articleId, mode: "now" }]);
  });
});

describe("unpublish", () => {
  it("takes the post down: it is gone from the live index, the slug stays reserved, and a republish is possible", async () => {
    const h = await approved();
    await publish(h);
    expect(await unpublishArticle(h.deps, { articleId: h.articleId, by: "admin" })).toEqual({ ok: true });
    const post = [...h.posts.values()][0]!;
    expect(post.state).toBe("gone");
    expect(pubState(h).live?.state).toBe("unpublished");
    expect(await unpublishArticle(h.deps, { articleId: h.articleId, by: "admin" })).toEqual({ ok: false, reason: "not_live" });
    // The slug still belongs to this article, so approving and publishing again works and keeps datePublished.
    const r = await approve(h);
    expect(r.ok).toBe(true);
    const out = await publish(h, "now", "again");
    expect(out).toMatchObject({ outcome: "published", version: 2, first: false });
    expect([...h.posts.values()][0]!.state).toBe("live");
  });
});
