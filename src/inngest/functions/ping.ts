import { inngest } from "../client";

/**
 * A8 smoke function. Trigger it from the Inngest dev server with event name "engine/ping".
 * DELETE this file when the first real function (weekly research, M5) exists.
 */
export const ping = inngest.createFunction(
  { id: "engine-ping", triggers: [{ event: "engine/ping" }] },
  async ({ step }) => {
    const at = await step.run("log-ping", async () => new Date().toISOString());
    return { ok: true, at };
  },
);
