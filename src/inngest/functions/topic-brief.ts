import { inngest } from "../client";
import { runPhaseB } from "@/engines/research/phase-b/run";
import { makeBriefDeps } from "@/lib/brief-deps";

const TOPIC_ID = /^top_[0-9a-f-]{36}$/;

/**
 * Engine 1, Phase B. Runs when a topic is approved (event "engine1/topic.approved", data: { topicId }) or when the
 * dashboard's "Make brief" button sends the same event. One topic at a time (concurrency 1). A repeated or late event is
 * harmless: the first step skips any topic that is not `approved`. Retries cover technical errors only; a brief that
 * fails the Quality Gate is recorded on the topic and waits for a human (file 03, B11).
 */
export const topicBrief = inngest.createFunction(
  {
    id: "engine1-topic-brief",
    concurrency: { limit: 1 },
    retries: 2,
    triggers: [{ event: "engine1/topic.approved" }],
  },
  async ({ event, step }) => {
    const topicId = (event.data as { topicId?: unknown } | undefined)?.topicId;
    if (typeof topicId !== "string" || !TOPIC_ID.test(topicId)) return { outcome: "skipped", reason: "bad_event" } as const;
    const expectedUpdatedAt = event.data?.expectedUpdatedAt;
    if (expectedUpdatedAt !== undefined && !Number.isSafeInteger(expectedUpdatedAt)) return { outcome: "skipped", reason: "bad_event" } as const;
    return runPhaseB(makeBriefDeps, { run: (name, fn) => step.run(name, fn) as never, sleep: (name, ms) => step.sleep(name, ms) }, { topicId, expectedUpdatedAt });
  },
);
