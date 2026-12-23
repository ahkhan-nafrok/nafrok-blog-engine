import { findDuePublishes } from "@/engines/publish/sweep";
import { makePublishDeps } from "@/lib/publish-deps";
import { inngest } from "../client";
import { publishRequestedEvent } from "../publish-events";

/** Every 10 minutes: asks for scheduled posts that are due, and for publish runs that died. A post can go live up to 10 minutes after its time. */
export const publishSweep = inngest.createFunction(
  { id: "engine4-publish-sweep", concurrency: { limit: 1 }, retries: 1, triggers: [{ cron: "*/10 * * * *" }] },
  async ({ step }) => {
    const found = await step.run("find", async () => {
      const deps = await makePublishDeps();
      const r = await findDuePublishes(deps);
      return { skipped: r.skipped ?? null, items: r.items, at: deps.now().toISOString() };
    });
    if (found.items.length) {
      await step.sendEvent("request-publish", found.items.map((i) => publishRequestedEvent({ ...i, at: new Date(found.at) })));
    }
    return { requested: found.items.length, skipped: found.skipped };
  },
);
