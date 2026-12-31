"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { applyPacketDecision, parsePacketDecision, type PacketOutcome } from "@/engines/research/approval/packet-decide";
import { sendTopicApproved } from "@/inngest/events";
import { adminContext } from "@/lib/admin/context";
import { requireAdmin } from "@/lib/auth/session";
import { MongoApprovalStore } from "@/lib/db/approval.repo";
import { MongoBriefStore } from "@/lib/db/brief.repo";

const TOPIC_ID = /^top_[0-9a-f-]{36}$/;

/**
 * "Make brief now" and "Try again" for an approved topic. It only sends the same event an approval sends; the status is
 * read first, so a topic that is not `approved` (already has a brief, or was moved on) is never started again.
 */
export async function startBriefAction(formData: FormData): Promise<void> {
  await requireAdmin();
  const topicId = formData.get("topicId");
  if (typeof topicId !== "string" || !TOPIC_ID.test(topicId)) redirect("/briefs?r=bad_request");
  const { siteId, cols } = await adminContext();
  const topic = await new MongoBriefStore(cols, siteId).getTopic(topicId);
  if (!topic) redirect("/briefs?r=not_found");
  if (topic.status !== "approved") redirect("/briefs?r=brief_not_allowed");
  const code = await sendTopicApproved(topicId, new Date(), topic.updatedAt).then(
    () => "brief_sent",
    () => "brief_not_sent",
  );
  revalidatePath("/briefs");
  redirect(`/briefs?r=${code}`);
}

/** Approve a finished brief for writing, or send it back with a reason. Conditional write: a stale page changes nothing. */
export async function packetDecisionAction(formData: FormData): Promise<void> {
  await requireAdmin();
  const topicId = formData.get("topicId");
  const decision = parsePacketDecision(formData.get("decision"));
  if (typeof topicId !== "string" || !TOPIC_ID.test(topicId) || !decision) redirect("/briefs?r=bad_request");
  const { siteId, cols } = await adminContext();
  const out: PacketOutcome = await applyPacketDecision(new MongoApprovalStore(cols.topics, cols.researchRuns, siteId), {
    topicId,
    packetVersion: Number(formData.get("packetVersion")),
    decision,
    note: formData.get("note"),
    now: new Date(),
  });
  let code: string;
  switch (out.kind) {
    case "applied":
      code = out.decision === "queue" ? "queued" : "sent_back";
      break;
    case "refused":
      code = out.reason;
      break;
    case "stale":
      code = "stale";
      break;
    case "not_found":
      code = "not_found";
      break;
  }
  revalidatePath("/briefs");
  revalidatePath(`/briefs/${topicId}`);
  redirect(`/briefs?r=${code}`);
}
