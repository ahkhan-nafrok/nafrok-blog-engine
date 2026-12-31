"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { packetProblems } from "@/engines/writer/contract";
import { sendArticleRequested } from "@/inngest/writer-events";
import { adminContext } from "@/lib/admin/context";
import { requireAdmin } from "@/lib/auth/session";
import { MongoArticleStore } from "@/lib/db/articles.repo";
import { MongoPacketSource } from "@/lib/db/packet-source";
import { TopicPacket } from "@/schemas/topic-packet";
import { INSIGHT_MAX_CHARS, LengthMode } from "@/schemas/writer/article";

const TOPIC_ID = /^top_[0-9a-f-]{36}$/;
const ARTICLE_ID = /^art_[0-9a-f-]{36}$/;
/** A `writing` article with no progress for this long was most likely killed (time limit, crash). */
const STALE_WRITING_MS = 15 * 60_000;

/**
 * "Write article" for a queued topic. Re-reads the topic and the brief on the server (the page may be old), saves the
 * article first (unique per topic, so a double click creates one), then sends the event that starts the writer.
 * If the event cannot be sent the article stays `requested` and "Start again" on the Articles page resends it.
 */
export async function writeArticleAction(formData: FormData): Promise<void> {
  await requireAdmin();
  const topicId = formData.get("topicId");
  if (typeof topicId !== "string" || !TOPIC_ID.test(topicId)) redirect("/articles?r=bad_request");
  const rawInsight = formData.get("insight");
  const insight = typeof rawInsight === "string" ? rawInsight.replace(/\r\n?/g, "\n").trim() : "";
  if (insight.length > INSIGHT_MAX_CHARS) redirect("/articles?r=insight_too_long");
  const length = LengthMode.safeParse(formData.get("length"));

  const { siteId, cols } = await adminContext();
  const source = new MongoPacketSource(cols, siteId);
  const topic = await source.getTopic(topicId);
  if (!topic) redirect("/articles?r=not_found");
  if (topic.status !== "queued") redirect("/articles?r=write_not_allowed");
  if (!topic.packetVersion || !Number.isSafeInteger(topic.packetVersion) || topic.packetVersion < 1) redirect("/articles?r=packet_unusable");
  const packet = TopicPacket.safeParse(await source.getPacket(topicId, topic.packetVersion));
  if (!packet.success || packetProblems(packet.data).length > 0) redirect("/articles?r=packet_unusable");

  const now = new Date();
  const { article, created } = await new MongoArticleStore(cols, siteId).createRequested({
    id: `art_${randomUUID()}`,
    siteId,
    topicId,
    displayKeyword: topic.displayKeyword,
    packetVersion: packet.data.packetVersion,
    insight: insight || undefined,
    lengthMode: length.success ? length.data : "auto",
    now,
  });
  if (!created) redirect("/articles?r=article_exists");
  const code = await sendArticleRequested(article._id, now).then(
    () => "write_sent",
    () => "write_not_sent",
  );
  revalidatePath("/articles");
  redirect(`/articles?r=${code}`);
}

/**
 * "Try again" (failed), "Start again" (requested, event never sent) and "Restart" (writing but stalled).
 * Conditional writes only: a stale page changes nothing. Finished work is kept, so a retry resumes where it stopped.
 */
export async function restartArticleAction(formData: FormData): Promise<void> {
  await requireAdmin();
  const articleId = formData.get("articleId");
  if (typeof articleId !== "string" || !ARTICLE_ID.test(articleId)) redirect("/articles?r=bad_request");
  const { siteId, cols } = await adminContext();
  const store = new MongoArticleStore(cols, siteId);
  const article = await store.get(articleId);
  if (!article) redirect("/articles?r=not_found");

  const now = new Date();
  let status = article.status;
  if (status === "writing") {
    if (now.getTime() - article.updatedAt.getTime() < STALE_WRITING_MS) redirect("/articles?r=restart_not_allowed");
    await store.fail(articleId, { kind: "pipeline", step: "stalled", reason: "No progress for 15 minutes; restarted by hand.", at: now });
    status = "failed";
  }
  if (status === "failed") {
    if ((await store.retry(articleId, now)) === "stale") redirect("/articles?r=stale");
  } else if (status !== "requested") {
    redirect("/articles?r=restart_not_allowed");
  }
  const code = await sendArticleRequested(articleId, now).then(
    () => "restart_sent",
    () => "write_not_sent",
  );
  revalidatePath("/articles");
  redirect(`/articles?r=${code}`);
}
