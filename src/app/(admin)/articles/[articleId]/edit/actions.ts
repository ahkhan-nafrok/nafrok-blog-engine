"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { buildHumanRevision } from "@/engines/writer/edit";
import { sendArticleDrafted } from "@/inngest/writer-events";
import { adminContext } from "@/lib/admin/context";
import { requireAdmin } from "@/lib/auth/session";
import { loadWriterConfig } from "@/lib/config/engine-2";
import { MongoArticleStore } from "@/lib/db/articles.repo";
import { MongoPacketSource } from "@/lib/db/packet-source";
import { TopicPacket } from "@/schemas/topic-packet";

const ARTICLE_ID = /^art_[0-9a-f-]{36}$/;

/** What the form gets back when a save did not happen: the reasons, and the text the owner typed (so nothing is lost). */
export type EditState = { problems: string[]; values: { title: string; summary: string; body: string } } | null;

const text = (v: FormDataEntryValue | null): string => (typeof v === "string" ? v : "");

/**
 * Saves the owner's edit as a NEW revision (Engine 2, Phase 8). The page may be old, so everything is re-read here:
 * the article must be finished (drafted or held) and still on the revision the edit started from; the checks run again
 * on the new text with the brief the article was written from. Nothing is overwritten: the earlier revision stays.
 */
export async function saveEditAction(_prev: EditState, formData: FormData): Promise<EditState> {
  await requireAdmin();
  const values = { title: text(formData.get("title")), summary: text(formData.get("summary")), body: text(formData.get("body")) };
  const fail = (...problems: string[]): EditState => ({ problems, values });

  const articleId = text(formData.get("articleId"));
  const base = Number(text(formData.get("baseRevision")));
  if (!ARTICLE_ID.test(articleId) || !Number.isInteger(base) || base < 1) return fail("That request was not understood. Nothing was saved.");

  let code: "edit_saved" | "edit_held";
  try {
    const { siteId, cols } = await adminContext();
    const store = new MongoArticleStore(cols, siteId);
    const source = new MongoPacketSource(cols, siteId);
    const article = await store.get(articleId);
    if (!article) return fail("The article no longer exists. Nothing was saved.");
    if (article.status !== "drafted" && article.status !== "held") return fail(`The article is "${article.status}" and cannot be edited now. Nothing was saved.`);
    if (article.currentRevision !== base) return fail("A newer revision was saved while you were editing. Copy your text somewhere safe, reload the page and apply your changes again. Nothing was saved.");
    if (!article.outline) return fail("The article has no outline on record, so the checks cannot run. Nothing was saved.");
    const previous = await store.getRevision(articleId, base);
    if (!previous) return fail("The revision you started from could not be found. Nothing was saved.");
    const packet = TopicPacket.safeParse(await source.getPacket(article.topicId, article.packetVersion));
    if (!packet.success) return fail("The brief this article was written from can no longer be read, so the checks cannot run. Nothing was saved.");

    const now = new Date();
    const built = buildHumanRevision({
      previous,
      ...values,
      packet: packet.data,
      outline: article.outline,
      insight: article.insight,
      lengthMode: article.lengthMode,
      config: loadWriterConfig(),
      now,
    });
    if (!built.ok) return fail(...built.problems);

    const saved = await store.saveHumanRevision({ articleId, basedOn: base, revision: built.revision, status: built.status, at: now, note: built.note });
    if (saved === "stale") return fail("A newer revision was saved while you were editing, so this one was not saved. Reload the page and try again.");
    code = built.status === "drafted" ? "edit_saved" : "edit_held";
    // Announce the new revision (ids only), as the writer does. Nobody may be listening yet; a failure here never undoes the save.
    await sendArticleDrafted({ articleId, revision: built.revision.revision, status: built.status }).catch((err: unknown) => {
      console.error("article edit: could not announce the revision:", err instanceof Error ? err.message : "unknown error");
    });
  } catch (err) {
    console.error("article edit: could not save:", err instanceof Error ? err.message : "unknown error");
    return fail("Could not save (the database or the settings could not be reached). Your text is still here; try again in a moment.");
  }
  revalidatePath("/articles");
  revalidatePath(`/articles/${articleId}`);
  redirect(`/articles/${articleId}?r=${code}`);
}
