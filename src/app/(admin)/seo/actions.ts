"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { saveSeoOverrides, type OverrideChanges } from "@/engines/seo/edit";
import { sendSeoRequested } from "@/inngest/seo-events";
import { requireAdmin } from "@/lib/auth/session";
import { loadSeoConfig } from "@/lib/config/engine-3";
import { getDb } from "@/lib/db/client";
import { MongoSeoSettingsStore } from "@/lib/db/seo-store";
import { makeSeoDeps } from "@/lib/seo-deps";

const ARTICLE_ID = /^art_[0-9a-f-]{36}$/;
const text = (v: FormDataEntryValue | null): string => (typeof v === "string" ? v.replace(/\r\n?/g, "\n").trim() : "");
const list = (raw: string): string[] => raw.split(/[\n,]/).map((x) => x.trim()).filter(Boolean);

/** `values` is what was submitted, handed back so a refused save never wipes what was typed. */
export type OverrideState = { problems: string[]; warnings: string[]; values?: Record<string, string | string[]> } | null;

/** Pause or resume Engine 3 (the flag in seoSettings). */
export async function setPausedAction(formData: FormData): Promise<void> {
  await requireAdmin();
  const paused = formData.get("paused") === "1";
  const siteId = loadSeoConfig().site.siteId;
  await new MongoSeoSettingsStore(await getDb()).setPaused(siteId, paused, "admin", new Date());
  revalidatePath("/seo");
  redirect(`/seo?r=${paused ? "seo_paused" : "seo_resumed"}`);
}

/** Starts Engine 3 for one article: "prepare" (first time), "retry" (after failed or held), "regenerate" (new model answer). */
export async function requestSeoAction(formData: FormData): Promise<void> {
  await requireAdmin();
  const articleId = text(formData.get("articleId"));
  const kind = text(formData.get("kind"));
  if (!ARTICLE_ID.test(articleId) || !["prepare", "retry", "regenerate"].includes(kind)) redirect("/seo?r=seo_bad_request");
  const now = new Date();
  const code = await sendSeoRequested(articleId, now, kind === "regenerate" ? String(now.getTime()) : undefined).then(
    () => "seo_requested",
    () => "seo_not_sent",
  );
  revalidatePath(`/seo/${articleId}`);
  redirect(`/seo/${articleId}?r=${code}`);
}

/** Saves your overrides with no model call. A blank field removes that override. Hard rules block; soft rules only warn. */
export async function saveOverridesAction(_prev: OverrideState, formData: FormData): Promise<OverrideState> {
  await requireAdmin();
  const articleId = text(formData.get("articleId"));
  if (!ARTICLE_ID.test(articleId)) return { problems: ["That request was not understood. Nothing was saved."], warnings: [] };
  const one = (name: string) => text(formData.get(name)) || null;
  const changes: OverrideChanges = {
    titleTag: one("titleTag"),
    metaDescription: one("metaDescription"),
    slug: one("slug"),
    primaryKeyword: one("primaryKeyword"),
    secondaryKeywords: list(text(formData.get("secondaryKeywords"))),
    category: one("category"),
    tags: formData.getAll("tags").filter((x): x is string => typeof x === "string"),
    socialTitle: one("socialTitle"),
    socialDescription: one("socialDescription"),
    relatedLinks: text(formData.get("relatedMode")) === "custom" ? formData.getAll("relatedLinks").filter((x): x is string => typeof x === "string") : null,
  };
  const values: Record<string, string | string[]> = {
    titleTag: text(formData.get("titleTag")), metaDescription: text(formData.get("metaDescription")), slug: text(formData.get("slug")), primaryKeyword: text(formData.get("primaryKeyword")),
    secondaryKeywords: text(formData.get("secondaryKeywords")), category: text(formData.get("category")), tags: formData.getAll("tags").filter((x): x is string => typeof x === "string"),
    socialTitle: text(formData.get("socialTitle")), socialDescription: text(formData.get("socialDescription")), relatedMode: text(formData.get("relatedMode")),
    relatedLinks: formData.getAll("relatedLinks").filter((x): x is string => typeof x === "string"),
  };
  let code: "seo_saved" | "seo_unchanged";
  try {
    const result = await saveSeoOverrides(await makeSeoDeps(), { articleId, changes, by: "admin" });
    if (!result.ok) return { problems: result.problems, warnings: [], values };
    code = result.changed ? "seo_saved" : "seo_unchanged";
  } catch (err) {
    console.error("seo overrides: save failed:", err instanceof Error ? err.message : "unknown error");
    return { problems: ["The save could not be completed (a database problem). Your choices were put back as they were; try again."], warnings: [], values };
  }
  revalidatePath(`/seo/${articleId}`);
  redirect(`/seo/${articleId}?r=${code}`);
}
