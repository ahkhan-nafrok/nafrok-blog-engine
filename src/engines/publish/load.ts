import { ArticleView, PacketView, RevisionView, SeoStateView, type PublishInput } from "./contract";
import type { PublishSource } from "./ports";

export type LoadResult = { ok: true; input: PublishInput } | { ok: false; id: string; message: string };

const issues = (e: { issues: Array<{ path: PropertyKey[]; message: string }> }) =>
  e.issues
    .slice(0, 3)
    .map((i) => `${i.path.map(String).join(".") || "(root)"}: ${i.message}`)
    .join("; ");

/**
 * Reads and validates everything one post is built from. The failure ids match the gate (P1 to P4). Reads only.
 */
export async function loadPublishInput(source: PublishSource, siteId: string, articleId: string): Promise<LoadResult> {
  const rawArticle = await source.getArticle(articleId);
  const article = ArticleView.safeParse(rawArticle);
  if (!article.success) return { ok: false, id: "P1", message: rawArticle ? `The article record is not in the shape Engine 4 expects (${issues(article.error)}).` : "The article does not exist." };
  if (article.data.siteId !== siteId) return { ok: false, id: "P1", message: "The article belongs to another site." };
  if (article.data.status !== "drafted") return { ok: false, id: "P1", message: `The article is "${article.data.status}", not drafted. Only a drafted article can be published.` };
  if (article.data.currentRevision < 1) return { ok: false, id: "P1", message: "The article has no revision yet." };

  const rawState = await source.getSeoState(articleId);
  const seoState = SeoStateView.safeParse(rawState);
  if (!seoState.success) return { ok: false, id: "P2", message: rawState ? `Engine 3's state record is not in the shape Engine 4 expects (${issues(seoState.error)}).` : "Engine 3 has not prepared this article yet." };
  if (seoState.data.status !== "ready") return { ok: false, id: "P2", message: `Engine 3's SEO packet is "${seoState.data.status}", not ready. Fix it on the SEO screen first.` };
  if (!seoState.data.currentPacketId) return { ok: false, id: "P2", message: "Engine 3 marked the article ready but points at no packet." };
  if (seoState.data.articleRevision !== article.data.currentRevision) {
    return { ok: false, id: "P3", message: `The SEO packet is for revision ${seoState.data.articleRevision}; the article is at revision ${article.data.currentRevision}. Wait for Engine 3 to prepare the new revision.` };
  }

  const rawPacket = await source.getPacket(seoState.data.currentPacketId);
  const packet = PacketView.safeParse(rawPacket);
  if (!packet.success) return { ok: false, id: "P4", message: rawPacket ? `The SEO packet is not in the shape Engine 4 expects (${issues(packet.error)}).` : "The SEO packet Engine 3 points at does not exist." };
  if (packet.data.articleId !== articleId || packet.data.articleRevision !== article.data.currentRevision) {
    return { ok: false, id: "P3", message: "The SEO packet belongs to a different article or revision than the current one." };
  }

  const rawRevision = await source.getRevision(articleId, article.data.currentRevision);
  const revision = RevisionView.safeParse(rawRevision);
  if (!revision.success) return { ok: false, id: "P1", message: rawRevision ? `The article revision is not in the shape Engine 4 expects (${issues(revision.error)}).` : `Revision ${article.data.currentRevision} of the article does not exist.` };

  return { ok: true, input: { article: article.data, revision: revision.data, seoState: seoState.data, packet: packet.data } };
}
