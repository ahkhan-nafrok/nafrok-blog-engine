/* eslint-disable @next/next/no-img-element -- previews of pictures on the image host; next/image would proxy them through this app */
import Link from "next/link";
import { notFound } from "next/navigation";
import { blogUrlOf } from "@/engines/publish/headtags";
import { reviewArticle } from "@/engines/publish/review";
import { formatWhen, clip } from "@/lib/admin/format";
import { requireAdmin } from "@/lib/auth/session";
import { makePublishDeps } from "@/lib/publish-deps";
import type { HeadTag } from "@/schemas/publish/snapshot";
import { Badge, Card, NoticeBanner, buttonClass } from "../../components";
import { approveAction, cancelScheduleAction, publishNowAction, saveAltAction, scheduleAction, unpublishAction, withdrawAction } from "../actions";
import { pubNoticeFor } from "../notices";

export const dynamic = "force-dynamic";
const ARTICLE_ID = /^art_[0-9a-f-]{36}$/;

const tagText = (t: HeadTag) => (t.tag === "meta" ? `${t.attrs.property ?? t.attrs.name}` : `link rel=${t.attrs.rel}`);
const tagValue = (t: HeadTag) => (t.tag === "meta" ? (t.attrs.content ?? "") : (t.attrs.href ?? ""));
const meta = (tags: HeadTag[], key: "name" | "property", n: string) => tags.find((t) => t.tag === "meta" && t.attrs[key] === n)?.attrs.content ?? "";
const KIND_TONE = { hard: "error", ack: "warn", info: "info" } as const;

export default async function PublishArticlePage({ params, searchParams }: { params: Promise<{ articleId: string }>; searchParams: Promise<{ r?: string; links?: string }> }) {
  await requireAdmin();
  const { articleId } = await params;
  const { r, links } = await searchParams;
  if (!ARTICLE_ID.test(articleId)) notFound();

  const deps = await makePublishDeps().catch(() => null);
  if (!deps) {
    return (
      <div className="space-y-6">
        <h1 className="text-xl font-semibold tracking-tight">Publish</h1>
        <Card>
          <p className="text-sm text-red-700">The publishing data could not be loaded (the database is not reachable). Nothing was changed. Reload in a moment.</p>
        </Card>
      </div>
    );
  }
  const siteId = deps.config.site.siteId;
  const { gate, pub, input } = await reviewArticle(deps, articleId, { bylineConfirmed: true, checkLinks: links === "1" });
  const paused = await deps.settings.isPaused(siteId);
  const snapshots = await deps.snapshots.listForArticle(siteId, articleId, 5);
  const post = await deps.posts.getByArticle(siteId, articleId);
  const c = gate.candidate;
  const title = input?.revision.title ?? articleId;
  const checks = gate.checks.filter((x) => x.id !== "P10");
  const canApprove = gate.hardOk && !!gate.contentHash;
  const approval = pub?.approval;
  const status = pub?.status ?? "draft";
  const stale = !!approval && !!gate.contentHash && approval.contentHash !== gate.contentHash;
  /** An approval that can still be used: matches what would go live, and no hold is waiting for a fresh decision. */
  const approvalValid = !!approval && !stale && (status === "approved" || status === "scheduled");
  const alt = pub?.alt;
  const imgUrl = c?.image.urls.hero ?? null;

  return (
    <div className="space-y-8">
      <div>
        <Link href="/publish" className="text-sm text-neutral-500 hover:text-neutral-900">
          ← Publish
        </Link>
        <h1 className="mt-1 break-words text-xl font-semibold tracking-tight">{clip(title, 140)}</h1>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
          <Badge tone={status === "held" ? "error" : status === "draft" ? "neutral" : "info"}>{status}</Badge>
          {pub?.live ? <Badge tone={pub.live.state === "live" ? "ok" : "warn"}>{pub.live.state === "live" ? `live, version ${pub.live.version}` : "unpublished"}</Badge> : <Badge>never published</Badge>}
          {paused ? <Badge tone="warn">Engine 4 paused</Badge> : null}
          <Link href={`/articles/${articleId}`} className="text-neutral-600 underline decoration-neutral-300 hover:decoration-neutral-900">
            Read the full article text
          </Link>
          <Link href={`/seo/${articleId}`} className="text-neutral-600 underline decoration-neutral-300 hover:decoration-neutral-900">
            SEO fields
          </Link>
        </div>
      </div>
      <NoticeBanner notice={pubNoticeFor(r)} />
      {pub?.failure && status === "held" ? (
        <Card title="Held">
          <p className="break-words text-sm text-red-700">
            {pub.failure.kind}: {pub.failure.reason}
          </p>
        </Card>
      ) : null}
      {stale ? (
        <Card>
          <p className="text-sm text-amber-800">What would go live no longer matches what you approved (something changed). Publishing is blocked until you withdraw this approval, review below and approve again.</p>
          <form action={withdrawAction} className="mt-3">
            <input type="hidden" name="articleId" value={articleId} />
            <button className={buttonClass.secondary}>Withdraw the old approval</button>
          </form>
        </Card>
      ) : null}

      <Card
        title="Checklist"
        aside={
          links === "1" ? null : (
            <Link href={`/publish/${articleId}?links=1`} className={buttonClass.secondary}>
              Check links now
            </Link>
          )
        }
      >
        <ul className="space-y-2 text-sm">
          {checks.map((k) => (
            <li key={k.id} className="flex flex-wrap items-start gap-2">
              <Badge tone={k.ok ? "ok" : KIND_TONE[k.kind]}>{k.ok ? "pass" : k.kind === "hard" ? "required" : k.kind === "ack" ? "warning" : "note"}</Badge>
              <span className="font-mono text-xs text-neutral-500">{k.id}</span>
              <span className="min-w-0 flex-1 break-words text-neutral-800">{k.id === "A3" && links !== "1" ? "Links are checked when you approve and again when publishing. Press Check links now to see them here." : k.message}</span>
            </li>
          ))}
        </ul>
      </Card>

      <Card title="Image">
        <div className="grid gap-6 md:grid-cols-2">
          <div>
            {imgUrl ? <img src={imgUrl} alt={alt?.text ?? ""} className="w-full rounded-lg border border-neutral-200" /> : <p className="text-sm text-neutral-600">No image yet. Engine 3 suggests: {input ? clip(input.packet.imageSpec.brief, 300) : "-"}</p>}
            {pub?.imageId && input ? <p className="mt-2 text-xs text-neutral-500">Brief from Engine 3: {clip(input.packet.imageSpec.brief, 300)}</p> : null}
          </div>
          <div className="space-y-4">
            <form action="/api/publish/images" method="post" encType="multipart/form-data" className="space-y-2">
              <input type="hidden" name="articleId" value={articleId} />
              <label className="block text-sm font-medium text-neutral-800" htmlFor="file">
                {pub?.imageId ? "Replace the image" : "Upload an image"} <span className="font-normal text-neutral-500">(JPEG, PNG or WebP, up to 4 MB, at least 1200 × 630 px, 16:9 works best)</span>
              </label>
              <input id="file" name="file" type="file" accept="image/jpeg,image/png,image/webp" required className="block w-full text-sm" />
              <button className={buttonClass.secondary}>Upload</button>
              {pub?.imageId ? <p className="text-xs text-amber-700">Uploading a new image cancels any approval.</p> : null}
            </form>
            {pub?.imageId ? (
              <form action={saveAltAction} className="space-y-2">
                <input type="hidden" name="articleId" value={articleId} />
                <label className="block text-sm font-medium text-neutral-800" htmlFor="alt">
                  Alt text <span className="font-normal text-neutral-500">(what the picture shows, for screen readers and search; up to {deps.config.limits.images.altMaxChars} characters)</span>
                </label>
                <textarea id="alt" name="alt" rows={2} maxLength={deps.config.limits.images.altMaxChars} defaultValue={alt?.text ?? ""} className="block w-full rounded-md border border-neutral-300 px-2 py-1.5 text-sm" />
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name="confirmed" value="1" defaultChecked={alt?.confirmed ?? false} /> The alt text matches this picture
                </label>
                <button className={buttonClass.secondary}>Save alt text</button>
              </form>
            ) : null}
          </div>
        </div>
      </Card>

      {c ? (
        <Card title="How it will look">
          <div className="grid gap-6 lg:grid-cols-2">
            <div>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-500">Google result</h3>
              <div className="rounded-lg border border-neutral-200 p-3">
                <div className="truncate text-xs text-neutral-600">{c.canonicalUrl}</div>
                <div className="mt-0.5 text-lg leading-snug text-blue-800">{c.head.title}</div>
                <div className="mt-0.5 text-sm text-neutral-700">{meta(c.head.tags, "name", "description")}</div>
              </div>
              <p className="mt-1 text-xs text-neutral-500">Google may choose its own title and snippet; this is what you are offering.</p>
            </div>
            <div>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-500">Facebook / LinkedIn / WhatsApp card</h3>
              <div className="overflow-hidden rounded-lg border border-neutral-200">
                <img src={c.image.urls.social} alt={c.image.alt} className="aspect-[1200/630] w-full object-cover" />
                <div className="bg-neutral-50 p-3">
                  <div className="text-xs uppercase text-neutral-500">{new URL(c.canonicalUrl).host}</div>
                  <div className="font-medium text-neutral-900">{meta(c.head.tags, "property", "og:title")}</div>
                  <div className="text-sm text-neutral-600">{clip(meta(c.head.tags, "property", "og:description"), 160)}</div>
                </div>
              </div>
            </div>
            <div>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-500">X (Twitter) large card</h3>
              <div className="overflow-hidden rounded-2xl border border-neutral-200">
                <img src={c.image.urls.social} alt={c.image.alt} className="aspect-[1200/630] w-full object-cover" />
                <div className="p-3 text-sm">
                  <div className="font-medium text-neutral-900">{meta(c.head.tags, "name", "twitter:title")}</div>
                  <div className="text-neutral-600">{clip(meta(c.head.tags, "name", "twitter:description"), 140)}</div>
                </div>
              </div>
            </div>
            <div className="text-sm text-neutral-700">
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-500">Address and byline</h3>
              <p className="break-all font-mono text-xs">{c.canonicalUrl}</p>
              <p className="mt-2">
                By {c.author.name}
                {c.author.jobTitle ? `, ${c.author.jobTitle}` : ""} · {c.readingMinutes} min read · {c.category.name}
              </p>
              <p className="mt-1 text-neutral-500">Blog index: {blogUrlOf(c.canonicalUrl)}</p>
              <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs">
                {c.authorLinks.map((l) => (
                  <li key={l.label}>
                    <span className="font-medium">{l.label}</span> <span className="break-all text-neutral-500">{l.url}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </Card>
      ) : null}

      {c ? (
        <details className="rounded-xl border border-neutral-200 bg-white p-5 shadow-sm">
          <summary className="cursor-pointer text-sm font-semibold uppercase tracking-wide text-neutral-500">Every tag and the structured data ({c.head.tags.length} tags, {c.jsonLd.length} blocks)</summary>
          <table className="mt-4 w-full text-left text-xs">
            <tbody>
              {c.head.tags.map((t, i) => (
                <tr key={i} className="border-t border-neutral-100 align-top">
                  <td className="whitespace-nowrap py-1 pr-3 font-mono text-neutral-600">{tagText(t)}</td>
                  <td className="break-all py-1 text-neutral-900">{tagValue(t)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-3 text-xs text-neutral-500">Dates are added at the moment of publishing (the structured data below shows the shape without them).</p>
          <pre className="mt-2 max-h-96 overflow-auto rounded-md bg-neutral-50 p-3 text-xs">{JSON.stringify(c.jsonLd, null, 2)}</pre>
        </details>
      ) : null}

      <Card title="Approve">
        {approvalValid && approval ? (
          <div className="space-y-2 text-sm">
            <p>
              Approved by {approval.by} at {formatWhen(approval.at)} for revision {approval.articleRevision}.
            </p>
            {approval.acknowledged.length ? (
              <ul className="list-disc pl-5 text-neutral-700">
                {approval.acknowledged.map((a) => (
                  <li key={a.id}>
                    {a.id}: {a.reason}
                  </li>
                ))}
              </ul>
            ) : null}
            <form action={withdrawAction}>
              <input type="hidden" name="articleId" value={articleId} />
              <button className={buttonClass.secondary}>Withdraw approval</button>
            </form>
          </div>
        ) : (
          <form action={approveAction} className="space-y-3 text-sm">
            <input type="hidden" name="articleId" value={articleId} />
            {status === "held" ? <p className="text-amber-800">This post was held (see the reason above). Fix what it says if needed, then approve again to continue.</p> : null}
            {!canApprove ? <p className="text-red-700">A required check fails (see the checklist). Fix it, then approve.</p> : null}
            {checks
              .filter((k) => k.kind === "ack" && !k.ok)
              .map((k) => (
                <div key={k.id} className="rounded-md border border-amber-200 bg-amber-50 p-3">
                  <label className="flex items-start gap-2">
                    <input type="checkbox" name={`ack_${k.id}`} value="1" className="mt-1" />
                    <span>
                      I accept this warning ({k.id}): {k.message}
                    </span>
                  </label>
                  <input name={`reason_${k.id}`} placeholder="Why this is acceptable (at least 5 characters)" maxLength={300} className="mt-2 block w-full rounded-md border border-neutral-300 px-2 py-1.5 text-sm" />
                </div>
              ))}
            <label className="flex items-start gap-2">
              <input type="checkbox" name="byline" value="1" className="mt-1" />I have read this article and it may carry the byline {input?.packet.author.name ?? "of the author"}.
            </label>
            <button className={buttonClass.primary} disabled={!canApprove}>
              Approve this exact version
            </button>
          </form>
        )}
      </Card>

      {approvalValid ? (
        <Card title="Publish">
          <div className="space-y-4 text-sm">
            {status === "scheduled" && pub?.publishAt ? (
              <p>
                Scheduled for <strong>{formatWhen(pub.publishAt)}</strong> (India time). It goes live within 10 minutes after that, if everything still matches what you approved.
              </p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <form action={publishNowAction}>
                <input type="hidden" name="articleId" value={articleId} />
                <button className={buttonClass.primary} disabled={paused}>
                  Publish now
                </button>
              </form>
              {status === "scheduled" ? (
                <form action={cancelScheduleAction}>
                  <input type="hidden" name="articleId" value={articleId} />
                  <button className={buttonClass.secondary}>Cancel schedule</button>
                </form>
              ) : null}
            </div>
            <form action={scheduleAction} className="flex flex-wrap items-end gap-2">
              <input type="hidden" name="articleId" value={articleId} />
              <label className="text-sm">
                <span className="block text-neutral-700">{status === "scheduled" ? "Change the time" : "Or schedule for"} (India time)</span>
                <input type="datetime-local" name="publishAt" required className="mt-1 rounded-md border border-neutral-300 px-2 py-1.5 text-sm" />
              </label>
              <button className={buttonClass.secondary}>Schedule</button>
            </form>
            {paused ? <p className="text-amber-700">Engine 4 is paused, so nothing publishes until you resume it on the Publish page.</p> : null}
          </div>
        </Card>
      ) : null}

      {pub?.live ? (
        <Card title="Live version">
          <div className="space-y-2 text-sm">
            <p>
              Version {pub.live.version} of revision {pub.live.articleRevision}, first published {formatWhen(pub.live.firstPublishedAt)}, last changed {formatWhen(pub.live.lastPublishedAt)}.
            </p>
            {post ? <p className="break-all font-mono text-xs">{post.canonicalUrl}</p> : null}
            {pub.live.state === "live" ? (
              <form action={unpublishAction}>
                <input type="hidden" name="articleId" value={articleId} />
                <button className={buttonClass.danger}>Take down (unpublish)</button>
                <span className="ml-2 text-xs text-neutral-500">The address answers &quot;gone&quot;; the slug is never reused.</span>
              </form>
            ) : (
              <p className="text-neutral-600">Taken down {formatWhen(pub.live.unpublishedAt)}. Approve and publish again to bring it back at the same address.</p>
            )}
            {snapshots.length ? <p className="text-xs text-neutral-500">Saved versions: {snapshots.map((s) => `v${s.version}`).join(", ")}</p> : null}
          </div>
        </Card>
      ) : null}

      {pub?.history.length ? (
        <Card title="History">
          <ul className="space-y-1 text-xs text-neutral-700">
            {[...pub.history].reverse().map((h, i) => (
              <li key={i}>
                {formatWhen(h.at)} · {h.event} · {h.by}
                {h.note ? ` · ${clip(h.note, 160)}` : ""}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}
