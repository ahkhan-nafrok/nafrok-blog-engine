import Link from "next/link";
import { notFound } from "next/navigation";
import { adminContext } from "@/lib/admin/context";
import { formatWhen, safeHttpUrl } from "@/lib/admin/format";
import { requireAdmin } from "@/lib/auth/session";
import { MongoArticleStore } from "@/lib/db/articles.repo";
import type { RevisionSummary } from "@/engines/writer/ports";
import type { ArticleDoc, ArticleRevisionDoc } from "@/schemas/writer/article";
import { Badge, Card, NoticeBanner, Stat, buttonClass } from "../../components";
import { noticeFor } from "../../notices";

export const dynamic = "force-dynamic";

const ARTICLE_ID = /^art_[0-9a-f-]{36}$/;

const STATUS_TONE: Record<ArticleDoc["status"], "ok" | "warn" | "error" | "info"> = {
  requested: "info",
  writing: "info",
  drafted: "ok",
  held: "warn",
  failed: "error",
};

function List({ items, empty }: { items: string[]; empty: string }) {
  if (items.length === 0) return <p className="text-sm text-neutral-600">{empty}</p>;
  return (
    <ul className="list-disc space-y-1 pl-5 text-sm text-neutral-800">
      {items.map((t, i) => (
        <li key={i} className="break-words">
          {t}
        </li>
      ))}
    </ul>
  );
}

/**
 * Read-only preview (file 04, section 11). The body is shown as PLAIN TEXT on purpose: no Markdown-to-HTML step, so
 * nothing in a draft can inject markup. Editing and approval belong to later work, not to this page.
 */
export default async function ArticlePreviewPage({ params, searchParams }: { params: Promise<{ articleId: string }>; searchParams: Promise<{ r?: string }> }) {
  await requireAdmin();
  const { articleId } = await params;
  const { r } = await searchParams;
  if (!ARTICLE_ID.test(articleId)) notFound();

  let article: ArticleDoc | null = null;
  let rev: ArticleRevisionDoc | null = null;
  let history: RevisionSummary[] = [];
  let loadFailed = false;
  try {
    const { siteId, cols } = await adminContext();
    const store = new MongoArticleStore(cols, siteId);
    article = await store.get(articleId);
    if (article && article.currentRevision > 0) {
      rev = await store.getRevision(articleId, article.currentRevision);
      history = await store.listRevisions(articleId);
    }
  } catch (err) {
    loadFailed = true;
    console.error("article preview: could not load:", err instanceof Error ? err.message : "unknown error");
  }
  if (loadFailed) {
    return (
      <div className="space-y-6">
        <Link href="/articles" className="text-sm text-neutral-600 underline">Back to Articles</Link>
        <Card>
          <p className="text-sm text-red-700">The article could not be loaded (the database is not reachable). Reload in a moment.</p>
        </Card>
      </div>
    );
  }
  if (!article) notFound();

  const failedIds = rev ? [...new Set(rev.checks.failures.map((f) => f.id))] : [];

  return (
    <div className="space-y-6">
      <Link href="/articles" className="text-sm text-neutral-600 underline decoration-neutral-300 hover:decoration-neutral-900">
        Back to Articles
      </Link>
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="break-words text-xl font-semibold tracking-tight">{rev?.title ?? article.displayKeyword}</h1>
          <Badge tone={STATUS_TONE[article.status]}>{article.status}</Badge>
          {rev ? <Badge tone={rev.checks.passed ? "ok" : "warn"}>{rev.checks.passed ? "checks passed" : `checks failed: ${failedIds.join(", ")}`}</Badge> : null}
        </div>
        <p className="mt-1 text-sm text-neutral-600">
          Keyword “{article.displayKeyword}” ·{" "}
          <Link href={`/briefs/${article.topicId}`} className="underline decoration-neutral-300 hover:decoration-neutral-900">
            the brief it was written from (v{article.packetVersion})
          </Link>{" "}
          · {formatWhen(article.updatedAt)}
        </p>
      </div>

      <NoticeBanner notice={noticeFor(r)} />

      {article.failure ? (
        <Card title="Why it stopped">
          <p className="break-words text-sm text-red-800">{article.failure.reason}</p>
          <p className="mt-1 text-xs text-neutral-500">At {article.failure.step}, {formatWhen(article.failure.at)}. Use Try again on the Articles page.</p>
        </Card>
      ) : null}

      {!rev ? (
        <Card>
          <p className="text-sm text-neutral-700">
            {article.status === "writing" || article.status === "requested"
              ? "The article is not finished yet. Reload in a minute."
              : "There is no saved draft for this article."}
          </p>
          {article.progress ? (
            <p className="mt-1 text-xs text-neutral-500">
              {article.progress.step}: {article.progress.done} of {article.progress.total}
            </p>
          ) : null}
        </Card>
      ) : (
        <>
          {article.status === "drafted" || article.status === "held" ? (
            <div>
              <Link href={`/articles/${articleId}/edit`} className={buttonClass.primary}>Edit this article</Link>
            </div>
          ) : null}

          <Card>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <Stat label="Words" value={rev.wordCount} />
              <Stat label="Cost" value={`$${rev.costUsd.toFixed(3)}`} hint="estimate" />
              <Stat label="Tokens" value={`${rev.tokens.input.toLocaleString("en-IN")} in`} hint={`${rev.tokens.output.toLocaleString("en-IN")} out`} />
              <Stat label="Revision" value={rev.revision} hint={rev.models.join(", ") || "human edit"} />
            </div>
            <p className="mt-4 break-words text-sm text-neutral-700">{rev.summary}</p>
          </Card>

          {history.length > 1 ? (
            <Card title={`Revisions (${history.length})`}>
              <ul className="space-y-1 text-sm">
                {history.map((h) => (
                  <li key={h.revision} className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">r{h.revision}</span>
                    <Badge tone={h.source === "human" ? "info" : "neutral"}>{h.source === "human" ? "your edit" : "written by the engine"}</Badge>
                    <span className="text-neutral-600">{h.wordCount.toLocaleString("en-IN")} words · {formatWhen(h.createdAt)}</span>
                    <Badge tone={h.checksPassed ? "ok" : "warn"}>{h.checksPassed ? "checks passed" : `failed: ${h.failedChecks.join(", ")}`}</Badge>
                    {h.revision === rev.revision ? <span className="text-xs text-neutral-500">(shown below)</span> : null}
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}

          <Card title={`Checks (${rev.checks.failures.length} failed)`}>
            {rev.checks.failures.length === 0 ? (
              <p className="text-sm text-emerald-800">Every check passed.</p>
            ) : (
              <ul className="space-y-1.5 text-sm">
                {rev.checks.failures.map((f, i) => (
                  <li key={i} className="break-words">
                    <Badge tone="error">{f.id}</Badge> <span className="text-neutral-800">{f.message}</span>
                  </li>
                ))}
              </ul>
            )}
            {rev.checks.notes.length ? (
              <div className="mt-4">
                <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-neutral-500">For your read-through</div>
                <List items={rev.checks.notes} empty="" />
              </div>
            ) : null}
          </Card>

          <div className="grid gap-6 md:grid-cols-2">
            <Card title={`Claims to verify (${rev.claimsToVerify.length})`}>
              <List items={rev.claimsToVerify} empty="None marked." />
            </Card>
            <Card title={`Open questions (${rev.unresolvedQuestions.length})`}>
              <List items={rev.unresolvedQuestions} empty="None." />
            </Card>
          </div>

          <Card title={`Sources used (${rev.sourcesUsed.length})`}>
            {rev.sourcesUsed.length === 0 ? (
              <p className="text-sm text-neutral-600">No key fact from the brief was used.</p>
            ) : (
              <ul className="space-y-1 text-sm">
                {rev.sourcesUsed.map((s) => {
                  const href = safeHttpUrl(s.url);
                  return (
                    <li key={s.url} className="break-words">
                      {href ? (
                        <a href={href} target="_blank" rel="noreferrer noopener" className="underline decoration-neutral-300 hover:decoration-neutral-900">
                          {s.title ?? s.url}
                        </a>
                      ) : (
                        s.title ?? s.url
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          {article.insight ? (
            <Card title="Your experience, as you typed it">
              <p className="whitespace-pre-wrap break-words text-sm text-neutral-800">{article.insight}</p>
            </Card>
          ) : null}

          <Card title="Article (plain text, Markdown marks shown as written)">
            <pre className="max-h-[70vh] overflow-auto whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-neutral-900">{rev.bodyMarkdown}</pre>
          </Card>

          <p className="text-xs text-neutral-500">
            Written with: {Object.entries(rev.ruleVersions).map(([k, v]) => `${k} ${v}`).join(", ")}.
          </p>
        </>
      )}
    </div>
  );
}
