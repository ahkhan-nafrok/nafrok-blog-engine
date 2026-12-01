import Link from "next/link";
import { loadWriterConfig } from "@/lib/config/engine-2";
import { adminContext } from "@/lib/admin/context";
import { clip, formatWhen } from "@/lib/admin/format";
import { requireAdmin } from "@/lib/auth/session";
import { MongoArticleStore } from "@/lib/db/articles.repo";
import { MongoPacketSource } from "@/lib/db/packet-source";
import type { QueuedTopic } from "@/engines/writer/ports";
import { INSIGHT_MAX_CHARS, type ArticleDoc, type ArticleRevisionDoc } from "@/schemas/writer/article";
import { Badge, Card, NoticeBanner, buttonClass } from "../components";
import { noticeFor } from "../notices";
import { restartArticleAction, writeArticleAction } from "./actions";

export const dynamic = "force-dynamic";

const STALE_WRITING_MS = 15 * 60_000;
const STALE_REQUESTED_MS = 2 * 60_000;

const FAILURE_LABEL: Record<NonNullable<ArticleDoc["failure"]>["kind"], string> = {
  technical: "technical failure",
  spend_cap: "stopped by a limit",
  rate_limited: "provider rate limit",
  topic_changed: "topic or brief changed",
  packet_invalid: "brief not usable",
  pipeline: "output kept failing checks",
};

function QueuedRow({ topic }: { topic: QueuedTopic }) {
  return (
    <li className="py-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="break-words font-medium text-neutral-900">{clip(topic.displayKeyword, 120)}</span>
        <Badge>queued</Badge>
        <Link href={`/briefs/${topic.topicId}`} className="text-xs text-neutral-600 underline decoration-neutral-300 hover:decoration-neutral-900">
          read the brief
        </Link>
      </div>
      <form action={writeArticleAction} className="mt-3 space-y-3">
        <input type="hidden" name="topicId" value={topic.topicId} />
        <label className="block text-sm text-neutral-700">
          Your own experience on this topic <span className="text-neutral-500">(optional, but it is the main thing that makes the article yours)</span>
          <textarea
            name="insight"
            rows={3}
            maxLength={INSIGHT_MAX_CHARS}
            placeholder="For example: what clients usually get wrong here, or what you do differently. Plain facts only; the writer will not add to them."
            className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm"
          />
        </label>
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-sm text-neutral-700">
            Length{" "}
            <select name="length" defaultValue="auto" className="ml-1 rounded-md border border-neutral-300 bg-white px-2 py-1 text-sm">
              <option value="auto">Standard for the topic</option>
              <option value="short">Shorter</option>
              <option value="long">Longer</option>
            </select>
          </label>
          <button className={buttonClass.primary}>Write article</button>
          <span className="text-xs text-neutral-500">Takes a few minutes. One article at a time.</span>
        </div>
      </form>
    </li>
  );
}

function RestartForm({ id, label }: { id: string; label: string }) {
  return (
    <form action={restartArticleAction} className="mt-2">
      <input type="hidden" name="articleId" value={id} />
      <button className={buttonClass.secondary}>{label}</button>
    </form>
  );
}

function ProgressRow({ a, now }: { a: ArticleDoc; now: Date }) {
  const age = now.getTime() - a.updatedAt.getTime();
  const stalled = (a.status === "writing" && age > STALE_WRITING_MS) || (a.status === "requested" && age > STALE_REQUESTED_MS);
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center gap-2">
        <Link href={`/articles/${a._id}`} className="break-words font-medium text-neutral-900 underline decoration-neutral-300 hover:decoration-neutral-900">
          {clip(a.displayKeyword, 120)}
        </Link>
        <Badge tone="info">{a.status === "requested" ? "waiting to start" : "writing"}</Badge>
        {a.progress ? (
          <span className="text-xs text-neutral-600">
            {a.progress.step}: {a.progress.done} of {a.progress.total}
          </span>
        ) : null}
        <span className="text-xs text-neutral-500">{formatWhen(a.updatedAt)}</span>
        {stalled ? <Badge tone="warn">no progress for a while</Badge> : null}
      </div>
      {stalled ? <RestartForm id={a._id} label={a.status === "requested" ? "Start again" : "Restart"} /> : null}
    </li>
  );
}

function FailedRow({ a }: { a: ArticleDoc }) {
  const f = a.failure;
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center gap-2">
        <Link href={`/articles/${a._id}`} className="break-words font-medium text-neutral-900 underline decoration-neutral-300 hover:decoration-neutral-900">
          {clip(a.displayKeyword, 120)}
        </Link>
        <Badge tone="error">{f ? FAILURE_LABEL[f.kind] : "failed"}</Badge>
        <span className="text-xs text-neutral-500">{formatWhen(f?.at ?? a.updatedAt)}</span>
      </div>
      {f ? (
        <p className="mt-1 break-words text-sm text-neutral-700">
          {f.reason} <span className="text-xs text-neutral-500">(at {f.step})</span>
        </p>
      ) : null}
      {a.draftUnits.length > 0 || a.outline ? <p className="mt-1 text-xs text-neutral-500">Finished work is kept: trying again resumes where it stopped.</p> : null}
      <RestartForm id={a._id} label="Try again" />
    </li>
  );
}

function DoneRow({ a, rev }: { a: ArticleDoc; rev: ArticleRevisionDoc | null }) {
  const failedChecks = rev ? [...new Set(rev.checks.failures.map((f) => f.id))] : [];
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center gap-2">
        <Link href={`/articles/${a._id}`} className="break-words font-medium text-neutral-900 underline decoration-neutral-300 hover:decoration-neutral-900">
          {clip(rev?.title ?? a.displayKeyword, 120)}
        </Link>
        <Badge tone={a.status === "drafted" ? "ok" : "warn"}>{a.status}</Badge>
        {rev ? <span className="text-xs text-neutral-600">{rev.wordCount} words</span> : null}
        {failedChecks.length ? <span className="text-xs text-amber-800">checks failed: {failedChecks.join(", ")}</span> : null}
        <span className="text-xs text-neutral-500">{formatWhen(a.updatedAt)}</span>
      </div>
    </li>
  );
}

export default async function ArticlesPage({ searchParams }: { searchParams: Promise<{ r?: string }> }) {
  await requireAdmin();
  const { r } = await searchParams;
  let data: { queued: QueuedTopic[]; articles: ArticleDoc[]; revisions: Map<string, ArticleRevisionDoc | null> } | null = null;
  try {
    const { siteId, cols } = await adminContext();
    const store = new MongoArticleStore(cols, siteId);
    const [queuedAll, articles] = await Promise.all([new MongoPacketSource(cols, siteId).listQueued(100), store.list({ limit: 200 })]);
    const withArticle = new Set(articles.map((a) => a.topicId));
    const done = articles.filter((a) => a.status === "drafted" || a.status === "held").slice(0, 50);
    const revs = await Promise.all(done.map(async (a) => [a._id, await store.latestRevision(a._id)] as const));
    data = { queued: queuedAll.filter((t) => !withArticle.has(t.topicId)), articles, revisions: new Map(revs) };
  } catch (err) {
    console.error("articles: could not load:", err instanceof Error ? err.message : "unknown error");
  }

  let packStatus: "placeholder" | "real" | "unknown" = "unknown";
  try {
    packStatus = loadWriterConfig().pack.status;
  } catch {
    packStatus = "unknown";
  }

  if (!data) {
    return (
      <div className="space-y-6">
        <h1 className="text-xl font-semibold tracking-tight">Articles</h1>
        <NoticeBanner notice={noticeFor(r)} />
        <Card>
          <p className="text-sm text-red-700">The articles could not be loaded (the database is not reachable). Nothing was changed. Reload in a moment.</p>
        </Card>
      </div>
    );
  }

  const now = new Date();
  const inProgress = data.articles.filter((a) => a.status === "requested" || a.status === "writing");
  const failed = data.articles.filter((a) => a.status === "failed");
  const done = data.articles.filter((a) => a.status === "drafted" || a.status === "held");

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Articles</h1>
        <p className="mt-1 text-sm text-neutral-600">
          Engine 2. Writing only: one queued topic becomes one draft. Nothing is published, and no SEO fields are written here.
        </p>
      </div>
      <NoticeBanner notice={noticeFor(r)} />
      {packStatus === "placeholder" ? (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          The writing pack is still a placeholder: the voice and the facts about NAFROK are not yours yet. Drafts are fine for testing the engine, not for publishing.
        </div>
      ) : null}

      <Card title={`Queued, ready to write (${data.queued.length})`}>
        {data.queued.length === 0 ? (
          <p className="text-sm text-neutral-600">None. Approve a finished brief for writing on the Briefs page.</p>
        ) : (
          <ul className="divide-y divide-neutral-100">{data.queued.map((t) => <QueuedRow key={t.topicId} topic={t} />)}</ul>
        )}
      </Card>

      <Card title={`In progress (${inProgress.length})`}>
        {inProgress.length === 0 ? <p className="text-sm text-neutral-600">Nothing is being written.</p> : <ul className="divide-y divide-neutral-100">{inProgress.map((a) => <ProgressRow key={a._id} a={a} now={now} />)}</ul>}
      </Card>

      <Card title={`Failed (${failed.length})`}>
        {failed.length === 0 ? <p className="text-sm text-neutral-600">None.</p> : <ul className="divide-y divide-neutral-100">{failed.map((a) => <FailedRow key={a._id} a={a} />)}</ul>}
      </Card>

      <Card title={`Drafted and held (${done.length})`}>
        {done.length === 0 ? (
          <p className="text-sm text-neutral-600">No drafts yet.</p>
        ) : (
          <ul className="divide-y divide-neutral-100">{done.map((a) => <DoneRow key={a._id} a={a} rev={data.revisions.get(a._id) ?? null} />)}</ul>
        )}
      </Card>
    </div>
  );
}
