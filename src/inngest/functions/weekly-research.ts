import { inngest } from "../client";
import { runPhaseA } from "@/engines/research/phase-a/run";
import { weeklyRunKey } from "@/engines/research/phase-a/run-key";
import { makeResearchDeps } from "@/lib/research-deps";

/**
 * Engine 1, Phase A. Runs every Monday 06:00 IST, or on demand with the event "engine1/research.requested"
 * (optional data: { runKey?, maxSeeds?, evidenceTopN?, shortlistSize? }).
 * Concurrency 1: two runs never overlap. The run key makes a retried or duplicated trigger harmless.
 */
export const weeklyResearch = inngest.createFunction(
  {
    id: "engine1-weekly-research",
    concurrency: { limit: 1 },
    retries: 2,
    triggers: [{ cron: "TZ=Asia/Kolkata 0 6 * * 1" }, { event: "engine1/research.requested" }],
  },
  async ({ event, step }) => {
    const data = (event.data ?? {}) as { runKey?: string; maxSeeds?: number; evidenceTopN?: number; shortlistSize?: number };
    const isCron = event.name === "inngest/scheduled.timer";
    const runKey = data.runKey ?? (isCron ? weeklyRunKey(new Date(event.ts ?? Date.now())) : `manual-${event.id ?? Date.now()}`);
    return runPhaseA(
      makeResearchDeps,
      { run: (name, fn) => step.run(name, fn) as never, sleep: (name, ms) => step.sleep(name, ms) },
      {
        runKey,
        trigger: isCron ? "schedule" : "manual",
        ...(data.maxSeeds ? { maxSeeds: data.maxSeeds } : {}),
        ...(data.evidenceTopN ? { evidenceTopN: data.evidenceTopN } : {}),
        ...(data.shortlistSize ? { shortlistSize: data.shortlistSize } : {}),
      },
    );
  },
);
