import { z } from "zod";
import { SiteId } from "./common";

/**
 * Settings that must change WITHOUT a deploy: pause switch and caps.
 * Stored in the `config` collection (document id "settings:<siteId>").
 * `null` for a cap means "not set" and the spend meter treats it as ZERO (fail closed).
 * Versioned content (seeds, thresholds, ...) stays in /config/*.json instead.
 */
export const RuntimeSettings = z.object({
  _id: z.string(),
  siteId: SiteId,
  engine1Paused: z.boolean(),
  monthlySpendCapUsd: z.number().positive().nullable(),
  weeklySerpCallCap: z.number().int().positive().nullable(),
  monthlySerpCallCap: z.number().int().positive().nullable(),
  updatedAt: z.date(),
  updatedBy: z.string(),
});
export type RuntimeSettings = z.infer<typeof RuntimeSettings>;
