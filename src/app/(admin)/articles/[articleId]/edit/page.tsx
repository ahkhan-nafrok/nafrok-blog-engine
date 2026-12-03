import Link from "next/link";
import { notFound } from "next/navigation";
import { adminContext } from "@/lib/admin/context";
import { requireAdmin } from "@/lib/auth/session";
import { MongoArticleStore } from "@/lib/db/articles.repo";
import type { ArticleDoc, ArticleRevisionDoc } from "@/schemas/writer/article";
import { Card } from "../../../components";
import { EditForm } from "./EditForm";

export const dynamic = "force-dynamic";

const ARTICLE_ID = /^art_[0-9a-f-]{36}$/;

/** The editor (Engine 2, Phase 8). Saving makes a new revision; it never changes the one you started from. */
export default async function ArticleEditPage({ params }: { params: Promise<{ articleId: string }> }) {
  await requireAdmin();
  const { articleId } = await params;
  if (!ARTICLE_ID.test(articleId)) notFound();

  let article: ArticleDoc | null = null;
  let rev: ArticleRevisionDoc | null = null;
  let loadFailed = false;
  try {
    const { siteId, cols } = await adminContext();
    const store = new MongoArticleStore(cols, siteId);
    article = await store.get(articleId);
    if (article && article.currentRevision > 0) rev = await store.getRevision(articleId, article.currentRevision);
  } catch (err) {
    loadFailed = true;
    console.error("article edit: could not load:", err instanceof Error ? err.message : "unknown error");
  }
  const back = (
    <Link href={`/articles/${articleId}`} className="text-sm text-neutral-600 underline decoration-neutral-300 hover:decoration-neutral-900">
      Back to the article
    </Link>
  );
  if (loadFailed) {
    return (
      <div className="space-y-6">
        {back}
        <Card>
          <p className="text-sm text-red-700">The article could not be loaded (the database is not reachable). Reload in a moment.</p>
        </Card>
      </div>
    );
  }
  if (!article) notFound();

  const editable = (article.status === "drafted" || article.status === "held") && rev !== null;
  return (
    <div className="space-y-6">
      {back}
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Edit article</h1>
        <p className="mt-1 text-sm text-neutral-600">Keyword “{article.displayKeyword}”. Editing revision {article.currentRevision}.</p>
      </div>
      {editable && rev ? (
        <EditForm articleId={articleId} baseRevision={rev.revision} initial={{ title: rev.title, summary: rev.summary, body: rev.bodyMarkdown }} />
      ) : (
        <Card>
          <p className="text-sm text-neutral-700">This article cannot be edited now (status: {article.status}).</p>
        </Card>
      )}
    </div>
  );
}
