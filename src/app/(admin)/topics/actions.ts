"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { applyDecision, parseDecision } from "@/engines/research/approval/decide";
import type { DecisionOutcome } from "@/engines/research/approval/types";
import { sendTopicApproved } from "@/inngest/events";
import { adminContext } from "@/lib/admin/context";
import { requireAdmin } from "@/lib/auth/session";
import { MongoApprovalStore } from "@/lib/db/approval.repo";

const TOPIC_ID = /^top_[0-9a-f-]{36}$/;

/**
 * Approve, reject, defer or reopen ONE topic. The browser only says which topic and which button was pressed; the
 * server re-reads the topic, applies the rules (engines/research/approval) and writes conditionally, so a stale page,
 * a double click or a second tab cannot do anything the rules forbid.
 */
export async function decideAction(formData: FormData): Promise<void> {
  await requireAdmin();
  const topicId = formData.get("topicId");
  const decision = parseDecision(formData.get("decision"));
  if (typeof topicId !== "string" || !TOPIC_ID.test(topicId) || !decision) redirect("/topics?r=bad_request");

  const { siteId, cols } = await adminContext();
  const store = new MongoApprovalStore(cols.topics, cols.researchRuns, siteId);
  const out: DecisionOutcome = await applyDecision(store, {
    topicId,
    decision,
    note: formData.get("note"),
    now: new Date(),
  });

  let code: string;
  switch (out.kind) {
    case "applied":
      if (out.to === "approved") {
        // The status is already saved. The event only starts the next stage; a failed send never undoes the approval.
        code = await sendTopicApproved(topicId, out.at, out.at).then(() => store.markDelivered(topicId, out.at)).then(
          () => "approved",
          () => "approved_no_event",
        );
      } else {
        code = out.to === "rejected" ? "rejected" : out.to === "deferred" ? "deferred" : "reopened";
      }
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
  revalidatePath("/topics");
  redirect(`/topics?r=${code}`);
}
