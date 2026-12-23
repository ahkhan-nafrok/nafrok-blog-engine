import type { PubLive, PubPostDoc, PubSnapshotDoc } from "@/schemas/publish/store";
import { postKey, snapshotId } from "@/schemas/publish/store";
import type { SnapshotContent } from "@/schemas/publish/snapshot";
import type { PublishDepsFactory, PublishStepApi } from "./deps";
import { reviewArticle } from "./review";
import { buildSnapshot } from "./snapshot";

export type PublishRequest = { articleId: string; mode: "now" | "scheduled"; /** Stable per trigger (the event id), so a retried claim step finds its own claim. */ runKey: string };

export type PublishOutcome =
  | { outcome: "skipped"; reason: string }
  | { outcome: "held"; articleId: string; kind: string; reason: string }
  | { outcome: "published"; articleId: string; slug: string; canonicalUrl: string; version: number; first: boolean; reused?: boolean; slugFrozen: boolean };

const ID = /^art_[0-9a-f-]{36}$/;
const MAX_VERSION_ATTEMPTS = 5;
const short = (t: string, n = 380) => (t.length <= n ? t : `${t.slice(0, n - 1)}…`);
const descriptionOf = (c: SnapshotContent) => c.head.tags.find((t) => t.tag === "meta" && t.attrs.name === "description")?.attrs.content ?? c.summary;

export function postDocOf(snap: SnapshotContent, a: { version: number; snapshotId: string; publishedAt: Date; modifiedAt: Date }): PubPostDoc {
  return {
    _id: postKey(snap.siteId, snap.slug),
    siteId: snap.siteId,
    articleId: snap.articleId,
    slug: snap.slug,
    canonicalUrl: snap.canonicalUrl,
    state: "live",
    snapshotId: a.snapshotId,
    version: a.version,
    title: snap.title,
    description: descriptionOf(snap),
    categoryId: snap.category.id,
    categoryName: snap.category.name,
    tags: snap.tags.map((t) => t.label),
    cardImageUrl: snap.image.urls.card,
    imageAlt: snap.image.alt,
    readingMinutes: snap.readingMinutes,
    publishedAt: a.publishedAt,
    modifiedAt: a.modifiedAt,
  };
}

type Claim = { go: false; outcome: PublishOutcome } | { go: true; runId: string };

/**
 * Engine 4, one publish run (blueprint sections 4 and 12). Plain TypeScript; the Inngest function supplies `step`.
 * Rules, as in the other engines: the database is the truth; every state change is conditional; a repeated or late
 * event changes nothing; the article, the SEO packet and every upstream record are only ever read.
 * Nothing is published unless the whole gate passes AND the approved fingerprint still matches what would go live.
 */
export async function runPublish(makeDeps: PublishDepsFactory, steps: PublishStepApi, req: PublishRequest): Promise<PublishOutcome> {
  if (!ID.test(req.articleId)) return { outcome: "skipped", reason: "bad_event" };

  const claim = await steps.run("claim", async (): Promise<Claim> => {
    const deps = await makeDeps();
    const siteId = deps.config.site.siteId;
    if (!deps.config.limits.enabled) return { go: false, outcome: { outcome: "skipped", reason: "disabled" } };
    if (await deps.settings.isPaused(siteId)) return { go: false, outcome: { outcome: "skipped", reason: "paused" } };
    const runId = `pubrun_${req.runKey}`;
    const r = await deps.states.claim({ siteId, articleId: req.articleId, runId, mode: req.mode, now: deps.now(), leaseMs: deps.config.limits.publish.leaseMinutes * 60_000, maxCrashes: deps.config.limits.publish.maxCrashes });
    return r === "claimed" ? { go: true, runId } : { go: false, outcome: { outcome: "skipped", reason: r === "busy" ? "busy_or_not_due" : "not_publishable" } };
  });
  if (!claim.go) return claim.outcome;

  return steps.run("publish", async (): Promise<PublishOutcome> => {
    const deps = await makeDeps();
    const siteId = deps.config.site.siteId;
    const hold = async (kind: string, reason: string): Promise<PublishOutcome> => {
      await deps.states.finishHeld({ siteId, articleId: req.articleId, runId: claim.runId, failure: { kind, reason: short(reason) }, now: deps.now() });
      return { outcome: "held", articleId: req.articleId, kind, reason: short(reason) };
    };
    // A person may have paused Engine 4 after the claim. Stop before changing anything public.
    if (await deps.settings.isPaused(siteId)) {
      await deps.states.finishHeld({ siteId, articleId: req.articleId, runId: claim.runId, failure: { kind: "paused", reason: "Engine 4 was paused while this publish was starting. Approve again when it is resumed." }, now: deps.now() });
      return { outcome: "held", articleId: req.articleId, kind: "paused", reason: "paused" };
    }
    if (!(await deps.states.touch(siteId, req.articleId, claim.runId, deps.now()))) return { outcome: "skipped", reason: "lost_claim" };

    const { gate, pub, input, image } = await reviewArticle(deps, req.articleId, { bylineConfirmed: null, checkLinks: true });
    const approval = pub?.approval;
    if (!pub || !approval) return hold("no_approval", "There is no approval on record.");
    if (!gate.hardOk || !gate.contentHash) {
      const failing = gate.checks.filter((c) => c.kind === "hard" && !c.ok).map((c) => `${c.id}: ${c.message}`);
      return hold("gate_failed", `A required check no longer passes. ${failing.join(" | ")}`);
    }
    if (gate.contentHash !== approval.contentHash) return hold("approval_stale", "What would go live differs from what you approved (the article, SEO packet, image, alt text or settings changed). Review and approve again.");
    const acked = new Set(approval.acknowledged.map((x) => x.id));
    const unacked = gate.needsAck.filter((id) => !acked.has(id));
    if (unacked.length) return hold("unacknowledged", `A new warning appeared since approval: ${unacked.join(", ")}. Review and approve again.`);
    if (pub.live?.state === "live" && pub.live.contentHash === gate.contentHash) return hold("nothing_changed", "Nothing changed since the live version, so there is nothing to publish.");

    // Build with real dates from the very records the gate just judged (hardOk guarantees both exist).
    if (!input || !image) return hold("gate_failed", "The article or its image could not be read.");

    const now = deps.now();
    const publishedAt = pub.live?.firstPublishedAt ?? now;
    const content = buildSnapshot({ config: deps.config, cloudName: deps.cloudName, input, image, alt: approval.altText, dates: { publishedAt, modifiedAt: now } });

    // Version = one after the live version. A snapshot may already hold that number because an earlier run saved it and then
    // died or was held (it never went live). Exactly the same content is reused (crash recovery); different content is an
    // orphan that stays in history, and the next free number is used. Snapshots are never changed or deleted.
    const baseVersion = (pub.live?.version ?? 0) + 1;
    let version = baseVersion;
    let snapId = snapshotId(req.articleId, version);
    let live: PubSnapshotDoc | null = null;
    let reused = false;
    for (let attempt = 0; attempt < MAX_VERSION_ATTEMPTS && !live; attempt++) {
      version = baseVersion + attempt;
      snapId = snapshotId(req.articleId, version);
      const doc: PubSnapshotDoc = { _id: snapId, siteId, articleId: req.articleId, version, contentHash: gate.contentHash, content, approvedBy: approval.by, approvedAt: approval.at, createdAt: now };
      if ((await deps.snapshots.insert(doc)) === "inserted") {
        live = doc;
        break;
      }
      const existing = await deps.snapshots.get(siteId, snapId);
      if (existing && existing.contentHash === gate.contentHash && existing.content.dates) {
        live = existing;
        reused = true;
      }
    }
    if (!live) return hold("snapshot_conflict", `Could not save a snapshot: versions ${baseVersion} to ${version} already exist with other content.`);
    const dates = live.content.dates!;
    const first = !pub.live;
    const publishedDate = new Date(Date.parse(dates.publishedAt));
    const modifiedDate = new Date(Date.parse(dates.modifiedAt));
    const post = postDocOf(live.content, { version, snapshotId: snapId, publishedAt: publishedDate, modifiedAt: modifiedDate });
    if ((await deps.posts.upsertLive(post)) === "slug_taken") return hold("slug_taken", `The address /${post.slug} was taken by another post just now.`);

    // The one narrow cross-engine write. Never blocks publishing: Engine 4's own post index already owns the address.
    const frozen = await deps.slugFreezer.freeze(siteId, req.articleId, post.slug).catch(() => false);

    const liveState: PubLive = { state: "live", version, snapshotId: snapId, articleRevision: input.revision.revision, packetId: input.packet._id, slug: post.slug, contentHash: gate.contentHash, firstPublishedAt: publishedDate, lastPublishedAt: modifiedDate };
    const fin = await deps.states.finishLive({ siteId, articleId: req.articleId, runId: claim.runId, live: liveState, now });
    if (fin === "stale") return { outcome: "skipped", reason: "lost_claim" };
    return { outcome: "published", articleId: req.articleId, slug: post.slug, canonicalUrl: post.canonicalUrl, version, first, slugFrozen: frozen, ...(reused ? { reused } : {}) };
  });
}
