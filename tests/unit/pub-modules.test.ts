/* eslint-disable @typescript-eslint/no-explicit-any -- tests build deliberately malformed records and fake drivers */
import { describe, expect, it } from "vitest";
import { decodeCursor, encodeCursor, toFullPost, toSummary } from "@/engines/publish/api-shape";
import { PacketView } from "@/engines/publish/contract";
import { buildRss, buildSitemap, xmlEscape } from "@/engines/publish/feed";
import { headProblems } from "@/engines/publish/headtags";
import { imageUrls, sniffImageType, uploadedImageProblems } from "@/engines/publish/images";
import { finalJsonLd, finalJsonLdProblems, jsonLdScriptText } from "@/engines/publish/jsonld";
import { hasVerifyMarker, headingsOf, linksOf, readingMinutes } from "@/engines/publish/markdown";
import { processUpload, type ImageHost } from "@/engines/publish/upload";
import { claimDecision } from "@/engines/publish/state";
import { isoWithOffset, parseLocalDateTime, scheduleProblem } from "@/engines/publish/time";
import { sha256, stable } from "@/engines/publish/hash";
import { buildSnapshot, contentHashOf } from "@/engines/publish/snapshot";
import { buildPubConfig, loadPubConfig, PubConfigError } from "@/lib/config/engine-4";
import { CloudinaryClient, CloudinaryError, signParams } from "@/lib/cloudinary";
import { HttpLinkChecker } from "@/lib/link-checker";
import { notifyPostChanged } from "@/lib/publish-notify";
import { tokenVerdict } from "@/lib/public-api";
import { cloudinaryEnvSchema, notifyEnvSchema, publicApiEnvSchema } from "@/lib/env";
import type { HeadTag } from "@/schemas/publish/snapshot";
import { makePubHarness, SITE } from "../helpers/pub-memory";

const cfg = loadPubConfig();
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]);

describe("config", () => {
  it("loads and has the founder trust links", () => {
    expect(cfg.presentation.authorLinks.map((l) => l.label)).toEqual(["LINKEDIN", "GITHUB", "EMAIL", "NAFROK"]);
    expect(cfg.presentation.authorLinks.find((l) => l.label === "EMAIL")?.url).toBe("mailto:ahkhan.nafrok@gmail.com");
    expect(cfg.presentation.author.sameAs).toEqual(expect.arrayContaining(["https://linkedin.com/in/ahmedhussainkhan", "https://github.com/ahkhan-nafrok"]));
  });
  it("every LinkedIn or GitHub profile in sameAs is also in authorLinks", () => {
    const links = new Set(cfg.presentation.authorLinks.map((l) => l.url));
    for (const u of cfg.presentation.author.sameAs.filter((x) => /linkedin|github/.test(x))) expect(links.has(u)).toBe(true);
  });
  it("refuses broken config with a message naming the file", () => {
    const raw = (over: any) => ({ site: cfg.site, limits: { ...cfg.limits, ...over.limits }, presentation: { ...cfg.presentation, ...over.presentation } });
    expect(() => buildPubConfig(raw({ presentation: { authorLinks: [{ label: "LINKEDIN", url: "javascript:alert(1)" }] } }))).toThrow(PubConfigError);
    expect(() => buildPubConfig(raw({ presentation: { twitter: { site: "nafrok", creator: null } } }))).toThrow(/like @name/);
    expect(() => buildPubConfig(raw({ presentation: { authorLinks: cfg.presentation.authorLinks.filter((l) => l.label !== "GITHUB") } }))).toThrow(/missing from authorLinks/);
    expect(() => buildPubConfig(raw({ limits: { images: { ...cfg.limits.images, minWidth: 9000 } } }))).toThrow(/maxSide/);
    expect(() => buildPubConfig(raw({ limits: { api: { ...cfg.limits.api, listDefault: 500 } } }))).toThrow(/listMax/);
    expect(() => buildPubConfig(raw({ limits: { extra: 1 } }))).toThrow(PubConfigError);
  });
});

describe("time", () => {
  it("formats with the +05:30 offset and parses India-time input", () => {
    expect(isoWithOffset(new Date("2026-12-17T04:30:00Z"), "+05:30")).toBe("2026-12-17T10:00:00+05:30");
    expect(parseLocalDateTime("2026-12-20T10:30", "+05:30")?.toISOString()).toBe("2026-12-20T05:00:00.000Z");
  });
  it("rejects impossible dates and bad shapes", () => {
    for (const v of ["2026-02-31T10:00", "2026-13-01T10:00", "2026-12-20 10:00", "", "tomorrow", "2026-12-20T25:00"]) expect(parseLocalDateTime(v, "+05:30")).toBeNull();
  });
  it("enforces the schedule window", () => {
    const now = new Date("2026-12-17T00:00:00Z");
    const s = cfg.limits.schedule;
    expect(scheduleProblem(new Date(now.getTime() + 60_000), now, s)).toMatch(/at least/);
    expect(scheduleProblem(new Date(now.getTime() + 3_600_000), now, s)).toBeNull();
    expect(scheduleProblem(new Date(now.getTime() + 181 * 86_400_000), now, s)).toMatch(/within/);
  });
});

describe("markdown helpers", () => {
  it("finds headings with stable unique ids and ignores code fences", () => {
    const md = "Intro\n\n## What is it?\ntext\n### What is it?\n```\n## not a heading\n```\n## Plan & cost";
    expect(headingsOf(md)).toEqual([
      { level: 2, text: "What is it?", id: "what-is-it" },
      { level: 3, text: "What is it?", id: "what-is-it-2" },
      { level: 2, text: "Plan & cost", id: "plan-cost" },
    ]);
  });
  it("detects VERIFY markers and extracts links", () => {
    expect(hasVerifyMarker("a [VERIFY: figure] b")).toBe(true);
    expect(hasVerifyMarker("nothing")).toBe(false);
    expect(linksOf("See [CRM](https://nafrok.com/services/crm) and https://example.com/x.")).toEqual(["https://nafrok.com/services/crm", "https://example.com/x"]);
    expect(readingMinutes(1384, 200)).toBe(7);
    expect(readingMinutes(10, 200)).toBe(1);
  });
});

describe("images", () => {
  it("reads the real type from the first bytes", () => {
    expect(sniffImageType(JPEG)).toBe("image/jpeg");
    expect(sniffImageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe("image/png");
    expect(sniffImageType(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]))).toBe("image/webp");
    expect(sniffImageType(new TextEncoder().encode("<svg onload=alert(1)>"))).toBeNull();
    expect(sniffImageType(new TextEncoder().encode("GIF89a"))).toBeNull();
    expect(sniffImageType(new Uint8Array())).toBeNull();
  });
  it("judges the size Cloudinary reports", () => {
    const l = cfg.limits.images;
    expect(uploadedImageProblems({ width: 1600, height: 900, bytes: 1000, format: "jpg" }, l)).toEqual([]);
    expect(uploadedImageProblems({ width: 1000, height: 900, bytes: 1000, format: "jpg" }, l)[0]).toMatch(/at least 1200/);
    expect(uploadedImageProblems({ width: 9000, height: 2000, bytes: 1000, format: "jpg" }, l)[0]).toMatch(/at most 8000/);
  });
  it("builds every address from the stored id and version", () => {
    const u = imageUrls({ cloudName: "demo", publicId: "blog/img_1", version: 123 }, cfg.presentation.images);
    expect(u.social).toBe("https://res.cloudinary.com/demo/image/upload/c_fill,g_auto,w_1200,h_630,f_jpg,q_auto/v123/blog/img_1.jpg");
    expect(u.jsonLd).toHaveLength(3);
    expect(u.jsonLd[0]).toContain("w_1280,h_720");
    expect(u.jsonLd[1]).toContain("w_1200,h_900");
    expect(u.jsonLd[2]).toContain("w_1200,h_1200");
    expect(u.jsonLd.every((x) => x.includes("c_lfill") && x.endsWith(".jpg"))).toBe(true);
    expect(u.hero).toContain("c_limit,w_1600,f_auto");
    expect(u.card).toContain("w_800,h_450");
    expect(imageUrls({ cloudName: "a b", publicId: "blog/x y", version: 1 }, cfg.presentation.images).hero).toContain("/a%20b/");
  });
});

describe("fingerprint hashing", () => {
  it("is stable across key order and ignores undefined", () => {
    expect(stable({ b: 1, a: [2, { d: 1, c: undefined }] })).toBe(stable({ a: [2, { c: undefined, d: 1 }], b: 1 }));
    expect(sha256({ a: 1 })).toMatch(/^[0-9a-f]{64}$/);
    expect(sha256({ a: 1 })).not.toBe(sha256({ a: 2 }));
  });
});

describe("head tags, JSON-LD and the snapshot (built from a real Engine 3 packet)", () => {
  it("Engine 4's contract accepts what Engine 3 really writes", async () => {
    const h = await makePubHarness();
    const packet = h.e3.packets[h.e3.packets.length - 1]!;
    expect(PacketView.safeParse(packet).success).toBe(true);
    expect(PacketView.safeParse({ ...packet, canonicalUrl: "http://nafrok.com/blog/x" }).success).toBe(false);
  });

  it("emits the complete tag set: Open Graph, Twitter, article, image, canonical, robots, author, RSS", async () => {
    const h = await makePubHarness();
    const img = await h.attachImage();
    const input = (await h.source.getArticle(h.articleId), (await (await import("@/engines/publish/load")).loadPublishInput(h.source, SITE, h.articleId)) as any).input;
    const snap = buildSnapshot({ config: cfg, cloudName: "democloud", input, image: img, alt: "Alt text here", dates: { publishedAt: new Date("2026-12-17T04:30:00Z"), modifiedAt: new Date("2026-12-18T04:30:00Z") } });
    const names = snap.head.tags.map((t) => (t.tag === "meta" ? (t.attrs.property ?? t.attrs.name) : `link:${t.attrs.rel}`));
    for (const n of ["description", "robots", "link:canonical", "author", "link:author", "link:alternate", "og:type", "og:site_name", "og:locale", "og:url", "og:title", "og:description", "og:image", "og:image:secure_url", "og:image:type", "og:image:width", "og:image:height", "og:image:alt", "article:published_time", "article:modified_time", "article:author", "article:section", "article:tag", "twitter:card", "twitter:title", "twitter:description", "twitter:image", "twitter:image:alt"]) {
      expect(names, n).toContain(n);
    }
    expect(names).not.toContain("keywords");
    expect(names).not.toContain("twitter:site"); // no handle configured
    const tag = (n: string) => snap.head.tags.find((t) => (t.tag === "meta" ? (t.attrs.property ?? t.attrs.name) : `link:${t.attrs.rel}`) === n)!;
    expect(tag("og:image").attrs.content).toBe(snap.image.urls.social);
    expect(tag("og:image:width").attrs.content).toBe("1200");
    expect(tag("og:locale").attrs.content).toBe("en_IN");
    expect(tag("twitter:card").attrs.content).toBe("summary_large_image");
    expect(tag("article:published_time").attrs.content).toBe("2026-12-17T10:00:00+05:30");
    expect(tag("link:alternate").attrs.href).toBe("https://nafrok.com/blog/rss.xml");
    expect(headProblems(snap.head, "https://nafrok.com", { requireDates: true, blogPath: "/blog" })).toEqual([]);
    expect(finalJsonLdProblems(snap.jsonLd, { requireDates: true })).toEqual([]);
  });

  it("adds X handles and the Facebook app id only when configured", async () => {
    const h = await makePubHarness();
    const img = await h.attachImage();
    const input = ((await (await import("@/engines/publish/load")).loadPublishInput(h.source, SITE, h.articleId)) as any).input;
    const c2 = { ...cfg, presentation: { ...cfg.presentation, twitter: { site: "@nafrok", creator: "@ahkhan" }, facebookAppId: "1234567890" } };
    const snap = buildSnapshot({ config: c2, cloudName: "d", input, image: img, alt: "x", dates: null });
    const flat = snap.head.tags.map((t) => `${t.attrs.property ?? t.attrs.name}=${t.attrs.content}`);
    expect(flat).toEqual(expect.arrayContaining(["twitter:site=@nafrok", "twitter:creator=@ahkhan", "fb:app_id=1234567890"]));
    expect(snap.head.tags.some((t) => t.attrs.property === "article:published_time")).toBe(false);
  });

  it("the fingerprint changes with every public input and not with dates", async () => {
    const h = await makePubHarness();
    const img = await h.attachImage();
    const input = ((await (await import("@/engines/publish/load")).loadPublishInput(h.source, SITE, h.articleId)) as any).input;
    const base = { config: cfg, cloudName: "d", input, image: img, alt: "alt" };
    const h0 = contentHashOf(base);
    expect(contentHashOf({ ...base })).toBe(h0);
    expect(contentHashOf({ ...base, alt: "alt2" })).not.toBe(h0);
    expect(contentHashOf({ ...base, cloudName: "other" })).not.toBe(h0);
    expect(contentHashOf({ ...base, image: { ...img, version: img.version + 1 } })).not.toBe(h0);
    expect(contentHashOf({ ...base, input: { ...input, revision: { ...input.revision, bodyMarkdown: `${input.revision.bodyMarkdown} x` } } })).not.toBe(h0);
    expect(contentHashOf({ ...base, input: { ...input, packet: { ...input.packet, metaDescription: "Another description of the post." } } })).not.toBe(h0);
    expect(contentHashOf({ ...base, input: { ...input, packet: { ...input.packet, tags: ["x"] } } })).not.toBe(h0);
    expect(contentHashOf({ ...base, config: { ...cfg, presentation: { ...cfg.presentation, authorLinks: cfg.presentation.authorLinks.slice(0, 2) } } })).not.toBe(h0);
    const a = buildSnapshot({ ...base, dates: { publishedAt: new Date(0), modifiedAt: new Date(0) } });
    const b = buildSnapshot({ ...base, dates: null });
    expect(a.dates).not.toBeNull();
    expect(b.dates).toBeNull();
    expect(contentHashOf(base)).toBe(h0);
  });

  it("drops non-http sources and placeholder related links", async () => {
    const h = await makePubHarness();
    const img = await h.attachImage();
    const input = ((await (await import("@/engines/publish/load")).loadPublishInput(h.source, SITE, h.articleId)) as any).input;
    input.revision.sourcesUsed = [{ url: "javascript:alert(1)", title: "bad" }, { url: "https://example.com/a" }];
    input.packet.relatedLinks = [{ id: "a", title: "Live", url: "https://nafrok.com/services/crm", status: "live" }, { id: "b", title: "Soon", url: "https://nafrok.com/services/erp", status: "placeholder" }];
    const snap = buildSnapshot({ config: cfg, cloudName: "d", input, image: img, alt: "x", dates: null });
    expect(snap.sources).toEqual([{ title: "https://example.com/a", url: "https://example.com/a" }]);
    expect(snap.relatedLinks).toEqual([{ title: "Live", url: "https://nafrok.com/services/crm" }]);
  });

  it("validators catch what would break a card or rich result", () => {
    const tags = (over: Record<string, string>): HeadTag[] => [
      { tag: "meta" as const, attrs: { name: "description", content: "d" } },
      { tag: "link" as const, attrs: { rel: "canonical", href: over.canonical ?? "https://nafrok.com/blog/x" } },
      { tag: "meta" as const, attrs: { property: "og:url", content: over.ogUrl ?? "https://nafrok.com/blog/x" } },
    ];
    const probs = headProblems({ title: "", tags: tags({ canonical: "https://evil.example/blog/x", ogUrl: "https://nafrok.com/blog/y" }) }, "https://nafrok.com", { requireDates: true, blogPath: "/blog" });
    expect(probs.join(" | ")).toMatch(/title is empty/);
    expect(probs.join(" | ")).toMatch(/not the site host/);
    expect(probs.join(" | ")).toMatch(/og:url differs/);
    expect(probs.join(" | ")).toMatch(/missing og:image/);
    expect(headProblems({ title: "t", tags: tags({ canonical: "https://nafrok.com/news/x", ogUrl: "https://nafrok.com/news/x" }) }, "https://nafrok.com", { requireDates: false, blogPath: "/blog" }).join()).toMatch(/not under \/blog/);
    expect(finalJsonLdProblems([{ "@context": "https://schema.org", "@type": "BlogPosting" }], { requireDates: true }).join()).toMatch(/missing image/);
    expect(finalJsonLdProblems([], { requireDates: false })).toEqual(["no BlogPosting block", "no BreadcrumbList block"]);
  });

  it("finalJsonLd never changes Engine 3's blocks and keeps script text safe", () => {
    const blocks = [{ "@context": "https://schema.org", "@type": "BlogPosting", headline: "</script><b>", author: { "@type": "Person", name: "A", sameAs: ["https://x.example/a"] } }];
    const before = JSON.stringify(blocks);
    const out = finalJsonLd({ blocks, imageUrls: ["https://i.example/1.jpg"], sameAs: ["https://x.example/a", "https://y.example/b"], dates: null });
    expect(JSON.stringify(blocks)).toBe(before);
    expect((out[0]!.author as any).sameAs).toEqual(["https://x.example/a", "https://y.example/b"]);
    expect(jsonLdScriptText(out[0]!)).not.toContain("</script>");
    expect(jsonLdScriptText(out[0]!)).toContain("\\u003c/script>");
  });
});

describe("claim decisions", () => {
  const base: any = { _id: "x", siteId: SITE, articleId: "a", status: "approved", approval: { at: new Date() }, history: [], createdAt: new Date(), updatedAt: new Date("2026-12-17T00:00:00Z") };
  const a = (over: any = {}) => ({ runId: "r1", mode: "now" as const, now: new Date("2026-12-17T01:00:00Z"), leaseMs: 600_000, maxCrashes: 2, ...over });
  it("covers every status", () => {
    expect(claimDecision(null, a())).toBe("skip");
    expect(claimDecision({ ...base, approval: undefined }, a())).toBe("skip");
    expect(claimDecision(base, a())).toBe("claim");
    expect(claimDecision(base, a({ mode: "scheduled" }))).toBe("skip");
    expect(claimDecision({ ...base, status: "scheduled", publishAt: new Date("2026-12-17T02:00:00Z") }, a({ mode: "scheduled" }))).toBe("busy");
    expect(claimDecision({ ...base, status: "scheduled", publishAt: new Date("2026-12-17T00:30:00Z") }, a({ mode: "scheduled" }))).toBe("claim");
    expect(claimDecision({ ...base, status: "scheduled", publishAt: new Date("2026-12-17T09:00:00Z") }, a())).toBe("claim");
    expect(claimDecision({ ...base, status: "held" }, a())).toBe("skip");
    expect(claimDecision({ ...base, status: "draft" }, a())).toBe("skip");
  });
  it("handles a run in progress, a dead run and the crash limit", () => {
    const publishing = { ...base, status: "publishing", runId: "r1" };
    expect(claimDecision(publishing, a())).toBe("claim"); // same run again
    expect(claimDecision({ ...publishing, runId: "r0", updatedAt: new Date("2026-12-17T00:55:00Z") }, a())).toBe("busy");
    expect(claimDecision({ ...publishing, runId: "r0" }, a())).toBe("takeover");
    expect(claimDecision({ ...publishing, runId: "r0", crashes: 2 }, a())).toBe("dead");
  });
});

describe("Cloudinary client", () => {
  it("signs exactly as Cloudinary documents (their published example)", () => {
    expect(signParams({ eager: "w_400,h_300,c_pad|w_260,h_200,c_crop", public_id: "sample_image", timestamp: "1315060510" }, "abcd")).toBe("bfd09f95f331f558cbd1320e67aa8d488770583e");
  });
  it("leaves file, cloud_name, resource_type, api_key out of the signature", () => {
    const p = { public_id: "a", timestamp: "1" };
    expect(signParams({ ...p, file: "x", api_key: "k", resource_type: "image", cloud_name: "c" }, "s")).toBe(signParams(p, "s"));
  });
  const creds = { cloudName: "demo", apiKey: "123456789012", apiSecret: "supersecretvalue-supersecret" };
  const ok = (body: any, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  it("uploads signed, never sends the secret, and parses the answer", async () => {
    let seen: { url: string; form: FormData } | null = null;
    const f = (async (url: string, init: any) => { seen = { url, form: init.body as FormData }; return ok({ public_id: "blog/img_1", version: 7, width: 1600, height: 900, bytes: 5000, format: "jpg" }); }) as unknown as typeof fetch;
    const r = await new CloudinaryClient(creds, f, () => 1700000000).upload({ bytes: JPEG, mime: "image/jpeg", publicId: "blog/img_1", tags: ["nafrok-blog"] });
    expect(r).toEqual({ publicId: "blog/img_1", version: 7, width: 1600, height: 900, bytes: 5000, format: "jpg" });
    expect(seen!.url).toBe("https://api.cloudinary.com/v1_1/demo/image/upload");
    expect(seen!.form.get("signature")).toBe(signParams({ overwrite: "false", public_id: "blog/img_1", tags: "nafrok-blog", timestamp: "1700000000" }, creds.apiSecret));
    expect(seen!.form.get("overwrite")).toBe("false");
    expect([...seen!.form.values()].some((v) => typeof v === "string" && v.includes(creds.apiSecret))).toBe(false);
  });
  it("turns errors into a clean message without credentials", async () => {
    const f = (async () => ok({ error: { message: "Invalid Signature" } }, 401)) as unknown as typeof fetch;
    const err = await new CloudinaryClient(creds, f).upload({ bytes: JPEG, mime: "image/jpeg", publicId: "a" }).catch((e) => e);
    expect(err).toBeInstanceOf(CloudinaryError);
    expect(err.message).toBe("Cloudinary refused the upload: Invalid Signature");
    expect(err.message).not.toContain(creds.apiSecret);
    const bad = (async () => ok({ public_id: "x", width: 0 })) as unknown as typeof fetch;
    await expect(new CloudinaryClient(creds, bad).upload({ bytes: JPEG, mime: "image/jpeg", publicId: "a" })).rejects.toThrow(/incomplete/);
  });
  it("destroy treats 'not found' as gone, and ping uses basic auth", async () => {
    const f = (async () => ok({ result: "not found" })) as unknown as typeof fetch;
    expect(await new CloudinaryClient(creds, f).destroy("a")).toBe(true);
    let auth = "";
    const p = (async (_u: string, init: any) => { auth = init.headers.Authorization; return ok({ status: "OK" }); }) as unknown as typeof fetch;
    expect(await new CloudinaryClient(creds, p).ping()).toBe("OK");
    expect(auth).toBe(`Basic ${Buffer.from(`${creds.apiKey}:${creds.apiSecret}`).toString("base64")}`);
  });
});

describe("upload processing", () => {
  const host = (over: Partial<ImageHost> = {}) => {
    const calls = { uploaded: [] as string[], destroyed: [] as string[] };
    const h: ImageHost & { calls: typeof calls } = {
      calls,
      async upload(a) { calls.uploaded.push(a.publicId); return { publicId: a.publicId, version: 9, width: 1600, height: 900, bytes: 4000, format: "jpg" }; },
      async destroy(id) { calls.destroyed.push(id); return true; },
      ...over,
    };
    return h;
  };
  const run = async (h: Awaited<ReturnType<typeof makePubHarness>>, i: ImageHost, bytes: Uint8Array = JPEG) => processUpload(h.deps, i, { articleId: h.articleId, by: "admin", bytes, newUuid: () => "11111111-1111-4111-8111-111111111111" });
  it("stores the image, points the article at it and pre-fills Engine 3's suggested alt", async () => {
    const h = await makePubHarness();
    const i = host();
    const r = await run(h, i);
    expect(r).toEqual({ ok: true, imageId: "img_11111111-1111-4111-8111-111111111111" });
    expect(i.calls.uploaded).toEqual(["blog/img_11111111-1111-4111-8111-111111111111"]);
    const s = h.states.get(`${SITE}:${h.articleId}`)!;
    expect(s.imageId).toBe("img_11111111-1111-4111-8111-111111111111");
    expect(s.alt?.confirmed).toBe(false);
    expect(s.alt!.text.length).toBeGreaterThan(5);
  });
  it("refuses disguised, empty and oversized files before calling Cloudinary", async () => {
    const h = await makePubHarness();
    const i = host();
    expect(await run(h, i, new TextEncoder().encode("<svg onload=alert(1)>"))).toEqual({ ok: false, code: "bad_type" });
    expect(await run(h, i, new Uint8Array())).toEqual({ ok: false, code: "empty" });
    expect(await run(h, i, new Uint8Array(cfg.limits.images.maxBytes + 1).fill(0xff))).toEqual({ ok: false, code: "too_big" });
    expect(i.calls.uploaded).toEqual([]);
  });
  it("deletes a picture Cloudinary reports as too small", async () => {
    const h = await makePubHarness();
    const i = host({ async upload(a) { return { publicId: a.publicId, version: 1, width: 600, height: 300, bytes: 100, format: "jpg" }; } });
    expect(await run(h, i)).toEqual({ ok: false, code: "too_small" });
    expect(h.images.size).toBe(0);
  });
  it("reports a host failure, and cleans up when a publish holds the article", async () => {
    const h = await makePubHarness();
    expect(await run(h, host({ async upload() { throw new Error("down"); } }))).toEqual({ ok: false, code: "host_error" });
    await h.attachImage();
    const s = h.states.get(`${SITE}:${h.articleId}`)!;
    s.status = "publishing";
    const i = host();
    expect(await run(h, i)).toEqual({ ok: false, code: "busy" });
    expect(i.calls.destroyed).toHaveLength(1);
  });
  it("an article that is not drafted cannot get an image", async () => {
    const h = await makePubHarness();
    h.e3.source.setStatus("held");
    expect(await run(h, host())).toEqual({ ok: false, code: "not_drafted" });
  });
});

describe("link checker", () => {
  const mk = (map: Record<string, Array<{ status: number; location?: string }>>) => {
    const seen: string[] = [];
    const f = (async (url: string, init: any) => {
      seen.push(`${init.method} ${url}`);
      const q = map[url];
      if (!q) throw Object.assign(new Error("boom"), { name: "TypeError" });
      const r = q.length > 1 ? q.shift()! : q[0]!;
      return new Response(null, { status: r.status, headers: r.location ? { location: r.location } : {} });
    }) as unknown as typeof fetch;
    return { checker: new HttpLinkChecker("nafrok.com", { timeoutMs: 1000, maxRedirects: 3 }, f), seen };
  };
  it("passes 200, follows same-host redirects, flags 404 and unreachable", async () => {
    const { checker } = mk({
      "https://nafrok.com/ok": [{ status: 200 }],
      "https://nafrok.com/moved": [{ status: 301, location: "/ok" }],
      "https://nafrok.com/missing": [{ status: 404 }],
    });
    const r = await checker.check(["https://nafrok.com/ok", "https://nafrok.com/moved", "https://nafrok.com/missing", "https://nafrok.com/down"]);
    expect(r.map((x) => x.ok)).toEqual([true, true, false, false]);
    expect(r[2]!.reason).toBe("HTTP 404");
    expect(r[3]!.reason).toBe("could not be reached");
  });
  it("never fetches another host or plain http, and stops redirect loops and cross-host redirects", async () => {
    const { checker, seen } = mk({
      "https://nafrok.com/loop": [{ status: 302, location: "/loop" }],
      "https://nafrok.com/away": [{ status: 302, location: "https://evil.example/x" }],
    });
    const r = await checker.check(["https://evil.example/a", "http://nafrok.com/a", "https://nafrok.com/loop", "https://nafrok.com/away"]);
    expect(r.every((x) => !x.ok)).toBe(true);
    expect(r[2]!.reason).toBe("too many redirects");
    expect(seen.some((s) => s.includes("evil.example"))).toBe(false);
  });
  it("retries with GET when HEAD is refused", async () => {
    const f = (async (_u: string, init: any) => new Response(null, { status: init.method === "HEAD" ? 405 : 200 })) as unknown as typeof fetch;
    const r = await new HttpLinkChecker("nafrok.com", { timeoutMs: 1000, maxRedirects: 3 }, f).check(["https://nafrok.com/a"]);
    expect(r[0]!.ok).toBe(true);
  });
});

describe("notify, tokens and env", () => {
  const change = { slug: "s", canonicalUrl: "https://nafrok.com/blog/s", kind: "published" as const };
  it("does nothing, harmlessly, when no hook is configured", async () => {
    expect(await notifyPostChanged({ change, baseUrl: "https://nafrok.com", blogPath: "/blog", env: {} })).toEqual({ revalidate: "skipped", indexNow: "skipped" });
  });
  it("posts the revalidate request with the secret header and IndexNow with the right body", async () => {
    const calls: any[] = [];
    const f = (async (url: string, init: any) => { calls.push({ url, init }); return new Response(null, { status: 200 }); }) as unknown as typeof fetch;
    const env = { SITE_REVALIDATE_URL: "https://nafrok.com/api/revalidate", REVALIDATE_SECRET: "a-secret-of-16-chars", INDEXNOW_KEY: "abcdef1234567890" };
    expect(await notifyPostChanged({ change, baseUrl: "https://nafrok.com", blogPath: "/blog", env, fetchImpl: f })).toEqual({ revalidate: "sent", indexNow: "sent" });
    expect(calls[0].init.headers["x-revalidate-secret"]).toBe(env.REVALIDATE_SECRET);
    expect(JSON.parse(calls[0].init.body)).toEqual({ paths: ["/blog", "/blog/s"], sitemap: true });
    expect(JSON.parse(calls[1].init.body)).toEqual({ host: "nafrok.com", key: env.INDEXNOW_KEY, keyLocation: `https://nafrok.com/${env.INDEXNOW_KEY}.txt`, urlList: [change.canonicalUrl] });
  });
  it("throws (so Inngest retries) on a failed revalidate or an IndexNow outage, but not on a missing key file", async () => {
    const env = { SITE_REVALIDATE_URL: "https://nafrok.com/api/revalidate", REVALIDATE_SECRET: "a-secret-of-16-chars" };
    const status = (s: number) => (async () => new Response(null, { status: s })) as unknown as typeof fetch;
    await expect(notifyPostChanged({ change, baseUrl: "https://nafrok.com", blogPath: "/blog", env, fetchImpl: status(500) })).rejects.toThrow(/revalidate/);
    await expect(notifyPostChanged({ change, baseUrl: "https://nafrok.com", blogPath: "/blog", env: { INDEXNOW_KEY: "abcdef1234567890" }, fetchImpl: status(503) })).rejects.toThrow(/IndexNow/);
    expect(await notifyPostChanged({ change, baseUrl: "https://nafrok.com", blogPath: "/blog", env: { INDEXNOW_KEY: "abcdef1234567890" }, fetchImpl: status(403) })).toMatchObject({ indexNow: "skipped" });
  });
  it("env groups: Cloudinary shape, token length, all-or-nothing revalidate pair", () => {
    expect(cloudinaryEnvSchema.safeParse({ CLOUDINARY_CLOUD_NAME: "demo", CLOUDINARY_API_KEY: "123456789012", CLOUDINARY_API_SECRET: "x".repeat(20) }).success).toBe(true);
    expect(cloudinaryEnvSchema.safeParse({ CLOUDINARY_CLOUD_NAME: "demo", CLOUDINARY_API_KEY: "abc", CLOUDINARY_API_SECRET: "x".repeat(20) }).success).toBe(false);
    expect(publicApiEnvSchema.safeParse({ PUBLIC_READ_TOKEN: "short" }).success).toBe(false);
    expect(notifyEnvSchema.safeParse({ SITE_REVALIDATE_URL: "https://nafrok.com/x" }).success).toBe(false);
    expect(notifyEnvSchema.safeParse({ SITE_REVALIDATE_URL: "", REVALIDATE_SECRET: "", INDEXNOW_KEY: "" }).success).toBe(true);
  });
  it("the public token check fails closed and compares exactly", () => {
    const token = "t".repeat(40);
    expect(tokenVerdict(`Bearer ${token}`, token)).toBe("ok");
    expect(tokenVerdict(`Bearer ${token}x`, token)).toBe("denied");
    expect(tokenVerdict(null, token)).toBe("denied");
    expect(tokenVerdict(token, token)).toBe("denied");
    expect(tokenVerdict("Bearer anything", undefined)).toBe("unconfigured");
    expect(tokenVerdict("Bearer short", "short")).toBe("unconfigured");
  });
});

describe("public API shapes and feeds", () => {
  it("returns only allow-listed fields; internals never leak", async () => {
    const h = await makePubHarness();
    await h.attachImage();
    const { approveArticle } = await import("@/engines/publish/review");
    const { runPublish } = await import("@/engines/publish/publish");
    expect((await approveArticle(h.deps, { articleId: h.articleId, by: "me@x.y", bylineConfirmed: true, acknowledgements: [{ id: "A1", reason: "test run" }, { id: "A2", reason: "test run" }] })).ok).toBe(true);
    await runPublish(async () => h.deps, h.step, { articleId: h.articleId, mode: "now", runKey: "k" });
    const post = [...h.posts.values()][0]!;
    const snap = [...h.snapshots.values()][0]!;
    const full = toFullPost(snap);
    const text = JSON.stringify(full);
    expect(Object.keys(full).sort()).toEqual(["author", "authorLinks", "bodyMarkdown", "canonicalUrl", "category", "faq", "head", "headings", "image", "jsonLd", "modifiedAt", "publishedAt", "publisher", "readingMinutes", "relatedLinks", "slug", "sources", "summary", "tags", "title", "version", "wordCount"]);
    for (const secret of ["me@x.y", "approval", "contentHash", "approvedBy", "packetId", "articleRevision", h.articleId, "siteId"]) expect(text, secret).not.toContain(secret);
    expect(Object.keys(toSummary(post, "+05:30")).sort()).toEqual(["canonicalUrl", "category", "description", "image", "modifiedAt", "publishedAt", "readingMinutes", "slug", "tags", "title"]);
    expect(JSON.stringify(toSummary(post, "+05:30"))).not.toContain(h.articleId);
  });
  it("cursors round-trip and reject garbage", () => {
    const c = encodeCursor({ publishedAt: new Date("2026-12-17T00:00:00Z"), slug: "my-post" });
    expect(decodeCursor(c)).toEqual({ publishedAt: new Date("2026-12-17T00:00:00Z"), slug: "my-post" });
    expect(decodeCursor(null)).toBeNull();
    expect(decodeCursor("!!!")).toBe("invalid");
    expect(decodeCursor(Buffer.from("1|../../etc").toString("base64url"))).toBe("invalid");
  });
  it("builds a valid RSS feed and sitemap data, with text escaped", () => {
    const p: any = { siteId: SITE, slug: "a-b", canonicalUrl: "https://nafrok.com/blog/a-b", title: 'A <b> & "c"', description: "d\u0001e", categoryName: "CRM & Sales", publishedAt: new Date("2026-12-17T00:00:00Z"), modifiedAt: new Date("2026-12-18T00:00:00Z") };
    const rss = buildRss(cfg, [p]);
    expect(rss).toContain("<title>A &lt;b&gt; &amp; &quot;c&quot;</title>");
    expect(rss).toContain("<guid isPermaLink=\"true\">https://nafrok.com/blog/a-b</guid>");
    expect(rss).toContain("Thu, 17 Dec 2026 00:00:00 GMT");
    expect(rss).not.toContain("\u0001");
    expect(rss.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(buildRss(cfg, [])).not.toContain("lastBuildDate");
    expect(buildSitemap(cfg, [p])).toEqual({ blogIndex: { loc: "https://nafrok.com/blog", lastmod: "2026-12-18T00:00:00.000Z" }, entries: [{ loc: "https://nafrok.com/blog/a-b", lastmod: "2026-12-18T00:00:00.000Z" }] });
    expect(xmlEscape("<&>\"'")).toBe("&lt;&amp;&gt;&quot;&apos;");
  });
});
