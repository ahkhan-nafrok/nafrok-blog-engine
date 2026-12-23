import Link from "next/link";
import { describeStatus } from "@/engines/publish/state";
import { clip, formatWhen } from "@/lib/admin/format";
import { requireAdmin } from "@/lib/auth/session";
import { makePublishDeps } from "@/lib/publish-deps";
import { Badge, Card, NoticeBanner, buttonClass } from "../components";
import { setPublishPausedAction } from "./actions";
import { pubNoticeFor } from "./notices";

export const dynamic = "force-dynamic";

const TONE: Record<string, "ok" | "warn" | "error" | "info" | "neutral"> = { Live: "ok", Approved: "info", Scheduled: "info", "Publishing now": "info", Held: "error", Unpublished: "warn", "Ready to review": "neutral", "Needs an image": "neutral" };

export default async function PublishListPage({ searchParams }: { searchParams: Promise<{ r?: string }> }) {
  await requireAdmin();
  const { r } = await searchParams;
  let rows: Array<{ articleId: string; title: string; seo: string; label: string; status: string; live: string | null; slug: string | null; publishAt: Date | undefined; failure: string | null }> = [];
  let paused = true;
  let enabled = true;
  let cloud = true;
  let failed = false;
  try {
    const deps = await makePublishDeps();
    const siteId = deps.config.site.siteId;
    paused = await deps.settings.isPaused(siteId);
    enabled = deps.config.limits.enabled;
    cloud = !!deps.cloudName;
    const drafted = await deps.source.listDrafted(50);
    const states = new Map((await deps.states.getMany(siteId, drafted.map((d) => d.articleId))).map((s) => [s.articleId, s]));
    rows = await Promise.all(
      drafted.map(async (d) => {
        const st = states.get(d.articleId) ?? null;
        const seoRaw = (await deps.source.getSeoState(d.articleId)) as { status?: unknown; articleRevision?: unknown } | null;
        const seoReady = seoRaw?.status === "ready" && seoRaw.articleRevision === d.currentRevision;
        const label = !seoReady ? "Waiting for SEO" : describeStatus(st, true);
        const post = st?.live?.state === "live" ? await deps.posts.getByArticle(siteId, d.articleId) : null;
        return { articleId: d.articleId, title: d.title ?? d.articleId, seo: seoReady ? "ready" : (typeof seoRaw?.status === "string" ? seoRaw.status : "not started"), label, status: st?.status ?? "draft", live: st?.live ? st.live.state : null, slug: post?.slug ?? null, publishAt: st?.publishAt, failure: st?.status === "held" ? (st.failure?.reason ?? null) : null };
      }),
    );
  } catch (err) {
    console.error("publish: could not load:", err instanceof Error ? err.message : "unknown error");
    failed = true;
  }

  if (failed) {
    return (
      <div className="space-y-6">
        <h1 className="text-xl font-semibold tracking-tight">Publish</h1>
        <Card>
          <p className="text-sm text-red-700">The publishing data could not be loaded (the database is not reachable). Nothing was changed. Reload in a moment.</p>
        </Card>
      </div>
    );
  }

  const live = rows.filter((x) => x.live === "live").length;
  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Publish</h1>
        <p className="mt-1 text-sm text-neutral-600">
          Engine 4. The last gate before a post is public. You attach an image, check exactly what the world will get, approve it, then publish now or schedule it. It never edits the article text or the SEO fields.
        </p>
      </div>
      <NoticeBanner notice={pubNoticeFor(r)} />

      <Card
        title="Engine 4 status"
        aside={
          <form action={setPublishPausedAction}>
            <input type="hidden" name="paused" value={paused ? "0" : "1"} />
            <button className={paused ? buttonClass.primary : buttonClass.secondary}>{paused ? "Resume Engine 4" : "Pause Engine 4"}</button>
          </form>
        }
      >
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Badge tone={paused ? "warn" : "ok"}>{paused ? "paused" : "running"}</Badge>
          <Badge tone={cloud ? "ok" : "error"}>{cloud ? "image hosting configured" : "image hosting not configured"}</Badge>
          <Badge tone="neutral">{live} live</Badge>
          {!enabled ? <Badge tone="error">switched off in config</Badge> : null}
        </div>
        {paused ? <p className="mt-2 text-sm text-neutral-600">While paused, nothing is published, by hand or on a schedule. You can still upload images and approve articles.</p> : null}
      </Card>

      <Card title={`Drafted articles (${rows.length}${rows.length >= 50 ? ", newest 50 shown" : ""})`}>
        {rows.length === 0 ? (
          <p className="text-sm text-neutral-600">No drafted articles yet. Write one on the Articles page.</p>
        ) : (
          <ul className="divide-y divide-neutral-100">
            {rows.map((row) => (
              <li key={row.articleId} className="py-4">
                <div className="flex flex-wrap items-center gap-2">
                  <Link href={`/publish/${row.articleId}`} className="break-words font-medium text-neutral-900 underline decoration-neutral-300 hover:decoration-neutral-900">
                    {clip(row.title, 120)}
                  </Link>
                  <Badge tone={TONE[row.label] ?? "neutral"}>{row.label}</Badge>
                  {row.live === "live" && row.status !== "draft" ? <Badge tone="ok">live version online</Badge> : null}
                  {row.publishAt ? <span className="text-xs text-neutral-500">at {formatWhen(row.publishAt)}</span> : null}
                </div>
                {row.slug ? <p className="mt-1 font-mono text-xs text-neutral-600">/blog/{row.slug}</p> : null}
                {row.failure ? <p className="mt-1 break-words text-sm text-red-700">{clip(row.failure, 300)}</p> : null}
                <div className="mt-2">
                  <Link href={`/publish/${row.articleId}`} className={buttonClass.secondary}>
                    Open
                  </Link>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
