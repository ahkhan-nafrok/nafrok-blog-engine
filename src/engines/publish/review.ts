import type { Acknowledgement, PubImageDoc, PubStateDoc } from "@/schemas/publish/store";
import type { PublishInput } from "./contract";
import type { PublishDeps } from "./deps";
import { evaluateGate, linksToCheck, type GateResult } from "./gate";
import { loadPublishInput } from "./load";

export type Reviewed = { gate: GateResult; pub: PubStateDoc | null; /** The exact records the gate judged, so a publish builds from the same ones. */ input: PublishInput | null; image: PubImageDoc | null };

/** Reads everything and runs the gate, including the live link check. Writes nothing. */
export async function reviewArticle(deps: PublishDeps, articleId: string, opts: { bylineConfirmed: boolean | null; checkLinks: boolean }): Promise<Reviewed> {
  const siteId = deps.config.site.siteId;
  const load = await loadPublishInput(deps.source, siteId, articleId);
  const pub = await deps.states.get(siteId, articleId);
  const image = pub?.imageId ? await deps.images.get(siteId, pub.imageId) : null;
  const slugOwner = load.ok ? await deps.posts.getBySlug(siteId, load.input.packet.slug) : null;
  let linkProblems: string[] | null = null;
  if (load.ok && opts.checkLinks) {
    const urls = linksToCheck(load.input, deps.config);
    linkProblems = (await deps.links.check(urls)).filter((r) => !r.ok).map((r) => `${r.url}${r.reason ? ` (${r.reason})` : ""}`);
  }
  return { gate: evaluateGate({ config: deps.config, cloudName: deps.cloudName, load, pub, image, slugOwner, linkProblems, bylineConfirmed: opts.bylineConfirmed }), pub, input: load.ok ? load.input : null, image };
}

export type ApproveResult =
  | { ok: true; contentHash: string }
  | { ok: false; reason: "gate" | "ack_required" | "reason_required" | "busy" | "stale"; detail: string };

/** Records your approval of exactly what the review showed (blueprint section 6). */
export async function approveArticle(deps: PublishDeps, a: { articleId: string; by: string; bylineConfirmed: boolean; acknowledgements: Acknowledgement[] }): Promise<ApproveResult> {
  const siteId = deps.config.site.siteId;
  const now = deps.now();
  await deps.states.ensure(siteId, a.articleId, now);
  const { gate, pub, input } = await reviewArticle(deps, a.articleId, { bylineConfirmed: a.bylineConfirmed, checkLinks: true });
  if (!gate.hardOk || !gate.contentHash || !pub?.imageId || !pub.alt) {
    const failing = gate.checks.filter((c) => c.kind === "hard" && !c.ok).map((c) => `${c.id}: ${c.message}`);
    return { ok: false, reason: "gate", detail: failing.join(" | ") || "The post is not ready." };
  }
  if (pub.status === "publishing") return { ok: false, reason: "busy", detail: "A publish run holds this article right now." };
  const given = new Map(a.acknowledgements.map((x) => [x.id, x.reason.trim()]));
  const missing = gate.needsAck.filter((id) => !given.has(id));
  if (missing.length) return { ok: false, reason: "ack_required", detail: `Acknowledge with a reason: ${missing.join(", ")}.` };
  const acknowledged = gate.needsAck.map((id) => ({ id, reason: given.get(id)! }));
  if (acknowledged.some((x) => x.reason.length < 5)) return { ok: false, reason: "reason_required", detail: "Each acknowledgement needs a reason of at least 5 characters." };
  if (!input) return { ok: false, reason: "gate", detail: "The article could not be read." };
  const ok = await deps.states.approve({
    siteId,
    articleId: a.articleId,
    now,
    approval: { at: now, by: a.by, articleRevision: input.revision.revision, packetId: input.packet._id, imageId: pub.imageId, altText: pub.alt.text.trim(), contentHash: gate.contentHash, bylineConfirmed: true, acknowledged },
  });
  return ok ? { ok: true, contentHash: gate.contentHash } : { ok: false, reason: "stale", detail: "The image or status changed while approving. Nothing was approved; review again." };
}

export type SimpleResult = { ok: true } | { ok: false; reason: string };

export async function withdrawApproval(deps: PublishDeps, a: { articleId: string; by: string }): Promise<SimpleResult> {
  const ok = await deps.states.withdraw({ siteId: deps.config.site.siteId, articleId: a.articleId, now: deps.now(), by: a.by });
  return ok ? { ok: true } : { ok: false, reason: "not_approved" };
}

export async function scheduleArticle(deps: PublishDeps, a: { articleId: string; by: string; publishAt: Date }): Promise<SimpleResult> {
  const now = deps.now();
  const s = deps.config.limits.schedule;
  const lead = a.publishAt.getTime() - now.getTime();
  if (lead < s.minLeadMinutes * 60_000) return { ok: false, reason: "too_soon" };
  if (lead > s.maxLeadDays * 86_400_000) return { ok: false, reason: "too_far" };
  const ok = await deps.states.schedule({ siteId: deps.config.site.siteId, articleId: a.articleId, publishAt: a.publishAt, now, by: a.by });
  return ok ? { ok: true } : { ok: false, reason: "not_approved" };
}

export async function cancelSchedule(deps: PublishDeps, a: { articleId: string; by: string }): Promise<SimpleResult> {
  const ok = await deps.states.cancelSchedule({ siteId: deps.config.site.siteId, articleId: a.articleId, now: deps.now(), by: a.by });
  return ok ? { ok: true } : { ok: false, reason: "not_scheduled" };
}

/** Takes a live post down. The public effect (the post answering 410) comes first; the workflow record follows. The slug stays reserved. */
export async function unpublishArticle(deps: PublishDeps, a: { articleId: string; by: string }): Promise<SimpleResult> {
  const siteId = deps.config.site.siteId;
  const pub = await deps.states.get(siteId, a.articleId);
  const post = await deps.posts.getByArticle(siteId, a.articleId);
  // Retryable: if an earlier attempt recorded the take-down but the page is still served, pressing again finishes it.
  const pageStillLive = post?.state === "live";
  if (!pub?.live || (pub.live.state !== "live" && !pageStillLive)) return { ok: false, reason: "not_live" };
  if (pub.status === "publishing") return { ok: false, reason: "busy" };
  const now = deps.now();
  if (pub.live.state === "live" && !(await deps.states.markUnpublished({ siteId, articleId: a.articleId, now, by: a.by }))) return { ok: false, reason: "busy" };
  await deps.posts.setGone(siteId, a.articleId, now);
  return { ok: true };
}
