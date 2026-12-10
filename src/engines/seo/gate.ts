import type { z } from "zod";
import { ArticleView, PacketView, RevisionView, type SeoInput } from "./contract";
import type { SeoSource } from "./ports";

export type GateReason = "article_not_found" | "not_drafted" | "stale_revision" | "revision_missing" | "packet_missing" | "contract_mismatch";
export type GateResult = { ok: true; input: SeoInput } | { ok: false; reason: GateReason; detail: string };

const no = (reason: GateReason, detail: string): GateResult => ({ ok: false, reason, detail });

function mismatch(what: string, error: z.ZodError): GateResult {
  // Paths and rule codes only: never echo stored text into errors or logs.
  const issues = error.issues.slice(0, 5).map((i) => `${i.path.join(".") || "(root)"}: ${i.code}`);
  return no("contract_mismatch", `${what} does not match Engine 3's contract (${issues.join("; ")})`);
}

/**
 * Loads everything Engine 3 needs for one article, or says exactly why it will not proceed.
 * Always reads the revision the article POINTS AT, never "the latest row": a human save inserts its row before it
 * moves the pointer and removes it again if the save is refused.
 * `expectedRevision` is the number carried by an event; omit it for the sweeper or a manual run.
 */
export async function loadSeoInput(source: SeoSource, req: { articleId: string; expectedRevision?: number }): Promise<GateResult> {
  const rawArticle = await source.getArticle(req.articleId);
  if (!rawArticle) return no("article_not_found", "No such article.");
  const article = ArticleView.safeParse(rawArticle);
  if (!article.success) return mismatch("The article", article.error);
  const a = article.data;
  if (a.status !== "drafted") return no("not_drafted", `The article is "${a.status}"; SEO is prepared only for drafted articles.`);
  if (a.currentRevision < 1) return no("revision_missing", "The article points at no revision.");
  if (req.expectedRevision !== undefined && req.expectedRevision !== a.currentRevision) {
    return no("stale_revision", `Asked for revision ${req.expectedRevision}; the article is on ${a.currentRevision}.`);
  }
  const rawRevision = await source.getRevision(a._id, a.currentRevision);
  if (!rawRevision) return no("revision_missing", `Revision ${a.currentRevision} was not found.`);
  const revision = RevisionView.safeParse(rawRevision);
  if (!revision.success) return mismatch("The revision", revision.error);
  if (revision.data.articleId !== a._id || revision.data.revision !== a.currentRevision) {
    return no("contract_mismatch", "The revision returned is not the one asked for.");
  }
  const rawPacket = await source.getPacket(a.topicId, a.packetVersion);
  if (!rawPacket) return no("packet_missing", `Topic Packet v${a.packetVersion} was not found.`);
  const packet = PacketView.safeParse(rawPacket);
  if (!packet.success) return mismatch("The Topic Packet", packet.error);
  if (packet.data.topicId !== a.topicId || packet.data.packetVersion !== a.packetVersion) {
    return no("contract_mismatch", "The Topic Packet returned is not the one asked for.");
  }
  return { ok: true, input: { article: a, revision: revision.data, packet: packet.data } };
}
