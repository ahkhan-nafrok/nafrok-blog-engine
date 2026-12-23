import type { PubConfig } from "@/lib/config/engine-4";
import type { SnapshotContent } from "@/schemas/publish/snapshot";
import type { PubImageDoc, PubPostDoc, PubStateDoc } from "@/schemas/publish/store";
import type { PublishInput } from "./contract";
import { headProblems } from "./headtags";
import { uploadedImageProblems } from "./images";
import { finalJsonLdProblems } from "./jsonld";
import { hasVerifyMarker, linksOf } from "./markdown";
import type { LoadResult } from "./load";
import { buildSnapshot, contentHashOf } from "./snapshot";

export type CheckKind = "hard" | "ack" | "info";
export type GateCheck = { id: string; kind: CheckKind; ok: boolean; message: string };

export type GateArgs = {
  config: PubConfig;
  cloudName: string;
  load: LoadResult;
  pub: PubStateDoc | null;
  image: PubImageDoc | null;
  /** The live-index row that owns the packet's slug, if any. */
  slugOwner: PubPostDoc | null;
  /** null = links were not checked (shown as "not checked"; at approval and publish they always are). */
  linkProblems: string[] | null;
  /** At approval: what the person ticked. At publish: null, and the stored approval is used. */
  bylineConfirmed: boolean | null;
};

export type GateResult = {
  checks: GateCheck[];
  /** Built whenever the post has everything it needs; null otherwise. */
  candidate: SnapshotContent | null;
  contentHash: string | null;
  /** Every hard check passed. */
  hardOk: boolean;
  /** Ids of acknowledgeable checks that failed. */
  needsAck: string[];
};

const host = (u: string) => {
  try {
    return new URL(u).host;
  } catch {
    return "";
  }
};

/** Same-host links the body and the related links point at: the ones Engine 4 can and should check by fetching. */
export function linksToCheck(input: PublishInput, config: PubConfig): string[] {
  const own = host(config.site.baseUrl);
  const all = [...linksOf(input.revision.bodyMarkdown), ...input.packet.relatedLinks.filter((l) => l.status === "live").map((l) => l.url)];
  return [...new Set(all)].filter((u) => host(u) === own).slice(0, config.limits.linkCheck.maxLinks);
}

const c = (id: string, kind: CheckKind, ok: boolean, message: string): GateCheck => ({ id, kind, ok, message });

/** Every check of blueprint section 5, computed from live data. Pure: the caller reads the records and checks the links. */
export function evaluateGate(a: GateArgs): GateResult {
  const l = a.config.limits;
  const checks: GateCheck[] = [];

  if (!a.load.ok) {
    checks.push(c(a.load.id, "hard", false, a.load.message));
    return { checks, candidate: null, contentHash: null, hardOk: false, needsAck: [] };
  }
  const { input } = a.load;
  const { packet, revision } = input;
  checks.push(c("P1", "hard", true, "The article is drafted."), c("P2", "hard", true, "Engine 3's SEO packet is ready."), c("P3", "hard", true, `The SEO packet matches revision ${revision.revision}.`));

  const kinds = new Set(packet.jsonLd.map((b) => String(b["@type"] ?? "")));
  const p4: string[] = [];
  if (!packet.checks.passed) p4.push(`Engine 3's own checks failed (${packet.checks.failures.map((f) => f.id).join(", ") || "no detail"})`);
  if (!kinds.has("BlogPosting")) p4.push("no BlogPosting block");
  if (!kinds.has("BreadcrumbList")) p4.push("no BreadcrumbList block");
  checks.push(c("P4", "hard", p4.length === 0, p4.length ? `The SEO packet is not usable: ${p4.join("; ")}.` : "The SEO packet is complete and its checks passed."));

  checks.push(c("P5", "hard", !hasVerifyMarker(revision.bodyMarkdown), hasVerifyMarker(revision.bodyMarkdown) ? "The article still has a [VERIFY …] marker. Resolve it in the article editor." : "No unresolved [VERIFY] markers."));

  // Image
  const img = a.image;
  const imgProblems: string[] = [];
  if (!a.cloudName) imgProblems.push("Image hosting is not configured (CLOUDINARY_CLOUD_NAME is missing).");
  if (!a.pub?.imageId) imgProblems.push("No image has been uploaded yet.");
  else if (!img) imgProblems.push("The image record is missing.");
  else {
    if (img.articleId !== input.article._id) imgProblems.push("The image belongs to a different article.");
    imgProblems.push(...uploadedImageProblems({ width: img.width, height: img.height, bytes: img.bytes, format: img.format }, l.images));
  }
  checks.push(c("P6", "hard", imgProblems.length === 0, imgProblems.length ? imgProblems.join(" ") : `Image attached (${img!.width}×${img!.height}px).`));

  const alt = a.pub?.alt;
  const altProblems: string[] = [];
  if (!alt?.text.trim()) altProblems.push("Alt text is empty.");
  else if (alt.text.length > l.images.altMaxChars) altProblems.push(`Alt text is ${alt.text.length} characters; the limit is ${l.images.altMaxChars}.`);
  if (alt && !alt.confirmed) altProblems.push('Tick "the alt text matches this image".');
  checks.push(c("P7", "hard", altProblems.length === 0, altProblems.length ? altProblems.join(" ") : "Alt text written and confirmed."));

  const slugProblems: string[] = [];
  if (a.slugOwner && a.slugOwner.articleId !== input.article._id) slugProblems.push(`The address /${packet.slug} already belongs to another post.`);
  if (a.pub?.live && a.pub.live.slug !== packet.slug) slugProblems.push(`This post is live at /${a.pub.live.slug}. A live address cannot change; reset the slug override on the SEO screen.`);
  checks.push(c("P8", "hard", slugProblems.length === 0, slugProblems.length ? slugProblems.join(" ") : `The address /${packet.slug} is free.`));

  // Candidate + P9 (needs image and alt)
  let candidate: SnapshotContent | null = null;
  let contentHash: string | null = null;
  if (img && a.pub?.imageId === img._id && alt?.text.trim()) {
    const build = { config: a.config, cloudName: a.cloudName, input, image: img, alt: alt.text.trim() };
    candidate = buildSnapshot({ ...build, dates: null });
    contentHash = contentHashOf(build);
    const probs = [
      ...headProblems(candidate.head, a.config.site.baseUrl, { requireDates: false, blogPath: a.config.presentation.blogPath, expectedCanonical: `${a.config.site.baseUrl.replace(/\/+$/, "")}${a.config.presentation.blogPath}/${packet.slug}` }),
      ...finalJsonLdProblems(candidate.jsonLd, { requireDates: false }),
    ];
    checks.push(c("P9", "hard", probs.length === 0, probs.length ? `The finished tags are not valid: ${probs.slice(0, 4).join("; ")}.` : "All head tags and structured data are valid."));
  } else {
    checks.push(c("P9", "hard", false, "Not checked yet: needs an image and alt text."));
  }

  const byline = a.bylineConfirmed ?? a.pub?.approval?.bylineConfirmed ?? false;
  checks.push(c("P10", "hard", byline, byline ? "Byline confirmed." : `Tick "I have read this article and it may carry the byline ${packet.author.name}".`));

  const placeholder = revision.checks?.notes.some((n) => /PLACEHOLDER writing pack/i.test(n)) || packet.publishBlockers.includes("writing_pack_placeholder");
  checks.push(c("A1", "ack", !placeholder, placeholder ? "This article was written with the placeholder writing pack (no real house style or proof points)." : "Written with a real writing pack."));
  checks.push(c("A2", "ack", !!packet.publisher.logoUrl, packet.publisher.logoUrl ? "Publisher logo set." : "No publisher logo address is set (Engine 3 publish config). Search engines may not show a logo."));
  const lp = a.linkProblems;
  checks.push(c("A3", "ack", lp === null ? false : lp.length === 0, lp === null ? "Links were not checked." : lp.length ? `A link does not answer normally: ${lp.slice(0, 3).join("; ")}.` : "Every checked link answers normally."));
  checks.push(c("A4", "ack", !!packet.author.url, packet.author.url ? "Author profile address set." : "The author has no profile address."));

  const omitted = packet.relatedLinks.filter((x) => x.status !== "live").length;
  checks.push(c("I1", "info", true, omitted ? `${omitted} related link(s) left out because their pages are not live yet.` : "All related links are live."));
  checks.push(c("I2", "info", true, packet.checks.warnings.length ? `Engine 3 warnings: ${packet.checks.warnings.slice(0, 3).join("; ")}` : "No warnings from Engine 3."));

  return {
    checks,
    candidate,
    contentHash,
    hardOk: checks.filter((x) => x.kind === "hard").every((x) => x.ok),
    needsAck: checks.filter((x) => x.kind === "ack" && !x.ok).map((x) => x.id),
  };
}
