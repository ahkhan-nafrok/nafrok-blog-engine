import { inngest } from "./client";

/** Event names in one place. The weekly function already listens to EVENT_RESEARCH_REQUESTED. */
export const EVENT_RESEARCH_REQUESTED = "engine1/research.requested";
/** Initial approval and manual retry share the Phase B listener. */
export const EVENT_TOPIC_APPROVED = "engine1/topic.approved";

export type ResearchRequest = { runKey: string; maxSeeds?: number; evidenceTopN?: number; shortlistSize?: number };

/** Throws when Inngest cannot be reached or keys are missing: callers show the failure, they never hide it. */
export async function sendResearchRequested(data: ResearchRequest): Promise<void> {
  await inngest.send({ name: EVENT_RESEARCH_REQUESTED, data });
}

/**
 * The database status is the truth; this event only TRIGGERS the next stage. The id makes a repeated send of the
 * same approval harmless (Inngest drops duplicate event ids), and a later re-approval gets a new id.
 */
export async function sendTopicApproved(topicId: string, at: Date, expectedUpdatedAt: Date): Promise<void> {
  await inngest.send({ id: `topic-approved:${topicId}:${at.getTime()}`, name: EVENT_TOPIC_APPROVED, data: { topicId, expectedUpdatedAt: expectedUpdatedAt.getTime() } });
}
