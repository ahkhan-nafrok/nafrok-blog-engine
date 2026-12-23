"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { approveArticle, cancelSchedule, scheduleArticle, unpublishArticle, withdrawApproval } from "@/engines/publish/review";
import { parseLocalDateTime } from "@/engines/publish/time";
import { sendPostChanged, sendPublishRequested } from "@/inngest/publish-events";
import { requireAdmin } from "@/lib/auth/session";
import { makePublishDeps } from "@/lib/publish-deps";

const ARTICLE_ID = /^art_[0-9a-f-]{36}$/;
const text = (v: FormDataEntryValue | null): string => (typeof v === "string" ? v.replace(/\r\n?/g, "\n").trim() : "");
const idOf = (formData: FormData): string => {
  const id = text(formData.get("articleId"));
  if (!ARTICLE_ID.test(id)) redirect("/publish?r=pub_bad_request");
  return id;
};
const back = (articleId: string, code: string): never => {
  revalidatePath(`/publish/${articleId}`);
  redirect(`/publish/${articleId}?r=${code}`);
};

/** Pause or resume Engine 4 (the flag in pubSettings). While paused nothing is published, by hand or on a schedule. */
export async function setPublishPausedAction(formData: FormData): Promise<void> {
  const session = await requireAdmin();
  const paused = formData.get("paused") === "1";
  const deps = await makePublishDeps();
  await deps.settings.setPaused(deps.config.site.siteId, paused, session.email, new Date());
  revalidatePath("/publish");
  redirect(`/publish?r=${paused ? "pub_paused" : "pub_resumed"}`);
}

/** Saves the alt text and whether you confirmed it matches the picture. A change cancels any approval. */
export async function saveAltAction(formData: FormData): Promise<void> {
  const session = await requireAdmin();
  const articleId = idOf(formData);
  const alt = text(formData.get("alt")).replace(/\s+/g, " ");
  const deps = await makePublishDeps();
  if (alt.length < 1 || alt.length > deps.config.limits.images.altMaxChars) return back(articleId, "alt_bad");
  const pub = await deps.states.get(deps.config.site.siteId, articleId);
  if (!pub?.imageId) return back(articleId, "alt_needs_image");
  const ok = await deps.states.setAlt({ siteId: deps.config.site.siteId, articleId, text: alt, confirmed: formData.get("confirmed") === "1", now: new Date(), by: session.email });
  return back(articleId, ok ? "alt_saved" : "alt_busy");
}

/** Records your approval of exactly what the review shows. Each accepted warning needs a typed reason. */
export async function approveAction(formData: FormData): Promise<void> {
  const session = await requireAdmin();
  const articleId = idOf(formData);
  const acknowledgements = ["A1", "A2", "A3", "A4"].flatMap((id) => (formData.get(`ack_${id}`) === "1" ? [{ id, reason: text(formData.get(`reason_${id}`)) }] : []));
  const r = await approveArticle(await makePublishDeps(), { articleId, by: session.email, bylineConfirmed: formData.get("byline") === "1", acknowledgements });
  const code = r.ok ? "pub_approved" : ({ gate: "pub_not_approved_gate", ack_required: "pub_ack_required", reason_required: "pub_reason_required", busy: "pub_busy", stale: "pub_stale" } as const)[r.reason];
  return back(articleId, code);
}

export async function withdrawAction(formData: FormData): Promise<void> {
  const session = await requireAdmin();
  const articleId = idOf(formData);
  const r = await withdrawApproval(await makePublishDeps(), { articleId, by: session.email });
  return back(articleId, r.ok ? "pub_withdrawn" : "pub_nothing_to_withdraw");
}

/** `publishAt` is a "datetime-local" value in India time (Asia/Kolkata). */
export async function scheduleAction(formData: FormData): Promise<void> {
  const session = await requireAdmin();
  const articleId = idOf(formData);
  const deps = await makePublishDeps();
  const at = parseLocalDateTime(text(formData.get("publishAt")), deps.config.presentation.utcOffset);
  if (!at) return back(articleId, "pub_bad_time");
  const r = await scheduleArticle(deps, { articleId, by: session.email, publishAt: at });
  return back(articleId, r.ok ? "pub_scheduled" : ({ too_soon: "pub_too_soon", too_far: "pub_too_far", not_approved: "pub_not_approved" } as Record<string, string>)[r.reason] ?? "pub_not_approved");
}

export async function cancelScheduleAction(formData: FormData): Promise<void> {
  const session = await requireAdmin();
  const articleId = idOf(formData);
  const r = await cancelSchedule(await makePublishDeps(), { articleId, by: session.email });
  return back(articleId, r.ok ? "pub_schedule_cancelled" : "pub_not_scheduled");
}

/** Asks the publish run to start. The run itself re-checks everything and compares the approval fingerprint. */
export async function publishNowAction(formData: FormData): Promise<void> {
  await requireAdmin();
  const articleId = idOf(formData);
  const deps = await makePublishDeps();
  const siteId = deps.config.site.siteId;
  if (await deps.settings.isPaused(siteId)) return back(articleId, "pub_publish_paused");
  const pub = await deps.states.get(siteId, articleId);
  if (!pub || !pub.approval || (pub.status !== "approved" && pub.status !== "scheduled")) return back(articleId, "pub_publish_not_approved");
  const code = await sendPublishRequested(articleId, new Date()).then(
    () => "pub_publish_sent",
    () => "pub_publish_not_sent",
  );
  return back(articleId, code);
}

export async function unpublishAction(formData: FormData): Promise<void> {
  const session = await requireAdmin();
  const articleId = idOf(formData);
  const deps = await makePublishDeps();
  const post = await deps.posts.getByArticle(deps.config.site.siteId, articleId);
  const r = await unpublishArticle(deps, { articleId, by: session.email });
  if (r.ok && post) await sendPostChanged({ articleId, slug: post.slug, canonicalUrl: post.canonicalUrl, kind: "unpublished" }, new Date()).catch(() => undefined);
  return back(articleId, r.ok ? "pub_unpublished" : r.reason === "busy" ? "pub_busy" : "pub_not_live");
}
