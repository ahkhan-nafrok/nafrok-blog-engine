import type { Collection } from "mongodb";
import { RuntimeSettings } from "@/schemas";

export const settingsId = (siteId: string) => `settings:${siteId}`;

export type SettingsSeed = {
  monthlySpendCapUsd?: number | undefined;
  weeklySerpCallCap?: number | undefined;
};

/**
 * Create the settings document if it does not exist. FAIL-CLOSED defaults:
 * engine paused, caps unset (an unset cap is treated as zero by the spend meter and SERP counter).
 * Existing documents are never overwritten.
 */
export async function ensureRuntimeSettings(
  col: Collection<RuntimeSettings>,
  siteId: string,
  seed: SettingsSeed = {},
): Promise<RuntimeSettings> {
  const defaults: RuntimeSettings = {
    _id: settingsId(siteId),
    siteId,
    engine1Paused: true,
    monthlySpendCapUsd: seed.monthlySpendCapUsd ?? null,
    weeklySerpCallCap: seed.weeklySerpCallCap ?? null,
    monthlySerpCallCap: null,
    updatedAt: new Date(),
    updatedBy: "db:init",
  };
  await col.updateOne({ _id: defaults._id }, { $setOnInsert: defaults }, { upsert: true });
  const doc = await col.findOne({ _id: defaults._id });
  return RuntimeSettings.parse(doc);
}

export async function getRuntimeSettings(
  col: Collection<RuntimeSettings>,
  siteId: string,
): Promise<RuntimeSettings> {
  const doc = await col.findOne({ _id: settingsId(siteId) });
  if (!doc) throw new Error(`Runtime settings missing for site "${siteId}". Run: npm run db:init`);
  return RuntimeSettings.parse(doc);
}

/** The only settings the `settings:set` script may change. Anything else is refused. */
export const SETTABLE_KEYS = [
  "engine1Paused",
  "monthlySpendCapUsd",
  "weeklySerpCallCap",
  "monthlySerpCallCap",
] as const;
export type SettableKey = (typeof SETTABLE_KEYS)[number];
export type SettingsChanges = Partial<Record<SettableKey, boolean | number | null>>;

/** Parse ["weeklySerpCallCap=300", "engine1Paused=false", "monthlySpendCapUsd=null"]. Throws on anything unclear. */
export function parseSettingsArgs(args: string[]): SettingsChanges {
  const out: SettingsChanges = {};
  for (const arg of args) {
    const at = arg.indexOf("=");
    if (at <= 0) throw new Error(`Bad argument "${arg}". Use key=value.`);
    const key = arg.slice(0, at);
    const raw = arg.slice(at + 1).trim();
    if (!(SETTABLE_KEYS as readonly string[]).includes(key)) {
      throw new Error(`Unknown setting "${key}". Allowed: ${SETTABLE_KEYS.join(", ")}`);
    }
    const k = key as SettableKey;
    if (k === "engine1Paused") {
      if (raw !== "true" && raw !== "false") throw new Error(`${k} must be true or false`);
      out[k] = raw === "true";
    } else if (raw === "null") {
      out[k] = null;
    } else {
      const n = Number(raw);
      if (raw === "" || !Number.isFinite(n)) throw new Error(`${k} must be a number or null`);
      out[k] = n;
    }
  }
  return out;
}

/** Pure: returns the validated new settings. Throws (Zod) when a value breaks a rule, e.g. a cap of 0. */
export function applySettingsChanges(
  current: RuntimeSettings,
  changes: SettingsChanges,
  by: string,
  now: Date = new Date(),
): RuntimeSettings {
  if (Object.keys(changes).length === 0) throw new Error("No changes given.");
  return RuntimeSettings.parse({ ...current, ...changes, updatedAt: now, updatedBy: by });
}

export async function updateRuntimeSettings(
  col: Collection<RuntimeSettings>,
  siteId: string,
  changes: SettingsChanges,
  by: string,
): Promise<{ before: RuntimeSettings; after: RuntimeSettings }> {
  const before = await getRuntimeSettings(col, siteId);
  const after = applySettingsChanges(before, changes, by);
  const { _id, ...fields } = after;
  await col.updateOne({ _id }, { $set: fields });
  return { before, after };
}