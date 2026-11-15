"use server";

import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { sendResearchRequested } from "@/inngest/events";
import { adminContext } from "@/lib/admin/context";
import {
  RUN_KEY_PATTERN,
  RUN_PRESETS,
  isResumable,
  newManualRunKey,
  parsePreset,
} from "@/lib/admin/research-requests";
import { requireAdmin } from "@/lib/auth/session";
import { getRuntimeSettings, updateRuntimeSettings } from "@/lib/db/settings";

/** Starts a NEW manual run. A paused engine would skip it without a trace, so the dashboard refuses up front. */
export async function runResearchAction(formData: FormData): Promise<void> {
  await requireAdmin();
  const preset = parsePreset(formData.get("preset"));
  if (!preset) redirect("/dashboard?r=bad_request");

  const { siteId, cols } = await adminContext();
  if ((await getRuntimeSettings(cols.config, siteId)).engine1Paused) redirect("/dashboard?r=paused_block");

  const runKey = newManualRunKey(new Date(), randomBytes(2).toString("hex"));
  const sent = await sendResearchRequested({ runKey, ...RUN_PRESETS[preset] }).then(
    () => true,
    () => false,
  );
  revalidatePath("/dashboard");
  redirect(sent ? `/dashboard?r=run_sent&k=${runKey}` : "/dashboard?r=run_failed");
}

/** Resumes an unfinished run by sending its SAME run key again (the pipeline fills only what is missing). */
export async function resumeRunAction(formData: FormData): Promise<void> {
  await requireAdmin();
  const runKey = formData.get("runKey");
  if (typeof runKey !== "string" || !RUN_KEY_PATTERN.test(runKey)) redirect("/dashboard?r=bad_request");

  const { siteId, cols } = await adminContext();
  const run = await cols.researchRuns.findOne({ siteId, runKey });
  if (!run || !isResumable(run, new Date())) redirect("/dashboard?r=resume_not_allowed");
  if ((await getRuntimeSettings(cols.config, siteId)).engine1Paused) redirect("/dashboard?r=paused_block");

  const sent = await sendResearchRequested({ runKey }).then(
    () => true,
    () => false,
  );
  revalidatePath("/dashboard");
  redirect(sent ? `/dashboard?r=resume_sent&k=${runKey}` : "/dashboard?r=run_failed");
}

/** The pause switch (file 01, section 9.6). Recorded in settings as updatedBy "dashboard:<email>". */
export async function setPausedAction(formData: FormData): Promise<void> {
  const admin = await requireAdmin();
  const value = formData.get("paused");
  if (value !== "true" && value !== "false") redirect("/dashboard?r=bad_request");

  const { siteId, cols } = await adminContext();
  await updateRuntimeSettings(cols.config, siteId, { engine1Paused: value === "true" }, `dashboard:${admin.email}`);
  revalidatePath("/dashboard");
  redirect(value === "true" ? "/dashboard?r=paused_on" : "/dashboard?r=paused_off");
}
