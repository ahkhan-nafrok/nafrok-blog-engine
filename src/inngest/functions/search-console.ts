import { accessToken, googleConfig } from "@/lib/gsc-oauth";
import { fetchReport, integrationEnabled } from "@/engines/research/search-console";
import { getDb } from "@/lib/db/client";
import { collectionsFor } from "@/lib/db/collections";
import { importWeek } from "@/lib/db/search-console";
import { getRuntimeSettings } from "@/lib/db/settings";
import { coreEnvSchema, readEnv } from "@/lib/env";
import { inngest } from "../client";

export const searchConsole = inngest.createFunction(
  {
    id: "engine1-search-console-weekly",
    concurrency: { limit: 1 },
    retries: 2,
    triggers: [{ cron: "TZ=Asia/Kolkata 23 8 * * 0" }],
  },
  async ({ step, event }) =>
    step.run("import-week", async () => {
      if (!integrationEnabled()) return { status: "disabled" };
      const { SITE_ID: siteId } = readEnv(coreEnvSchema);
      const db = await getDb();
      if ((await getRuntimeSettings(collectionsFor(db).config, siteId)).engine1Paused)
        return { status: "paused" };
      const config = googleConfig();
      if (!config) throw new Error("Check Google OAuth settings in Vercel");
      return importWeek(db, siteId, new Date(event.ts ?? Date.now()), async (dates) =>
        fetchReport(await accessToken(db, siteId, config), dates),
      );
    }),
);
