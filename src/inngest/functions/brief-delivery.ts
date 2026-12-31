import { coreEnvSchema, readEnv } from "@/lib/env";
import { MongoApprovalStore } from "@/lib/db/approval.repo";
import { getCollections } from "@/lib/db/collections";
import { getRuntimeSettings } from "@/lib/db/settings";
import { inngest } from "../client";
import { sendTopicApproved } from "../events";

// Approval and pendingBriefAt are one Mongo write. Replay the original event ID
// after an interrupted send, then clear only that approval's delivery marker.
export const briefDelivery = inngest.createFunction(
  {
    id: "engine1-brief-delivery",
    concurrency: { limit: 1 },
    retries: 2,
    triggers: [{ cron: "*/15 * * * *" }],
  },
  async ({ step }) =>
    step.run("deliver", async () => {
      const { SITE_ID: siteId } = readEnv(coreEnvSchema);
      const cols = await getCollections();
      if ((await getRuntimeSettings(cols.config, siteId)).engine1Paused) return { paused: true };
      const store = new MongoApprovalStore(cols.topics, cols.researchRuns, siteId);
      const pending = await store.pendingBriefs(new Date());
      for (const { topicId, at } of pending) {
        const approval = new Date(at);
        await sendTopicApproved(topicId, approval, approval);
        await store.markDelivered(topicId, approval);
      }
      return { delivered: pending.length };
    }),
);
