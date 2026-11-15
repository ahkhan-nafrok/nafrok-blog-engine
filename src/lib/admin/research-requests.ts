import type { RunStatus } from "@/schemas";

/** A run key is typed into events and shown in the dashboard: letters, digits, underscore and hyphen only. */
export const RUN_KEY_PATTERN = /^[A-Za-z0-9_-]{1,80}$/;

/**
 * What the dashboard buttons ask the weekly function to do. "full" sends no limits, so the function uses the
 * defaults from config (all seeds, evidence top N, shortlist size). "small" is the cheap acceptance run.
 */
export const RUN_PRESETS = {
  full: {},
  small: { maxSeeds: 3, evidenceTopN: 6, shortlistSize: 4 },
} as const;
export type RunPreset = keyof typeof RUN_PRESETS;

export function parsePreset(value: unknown): RunPreset | null {
  return value === "full" || value === "small" ? value : null;
}

/** manual-YYYYMMDDHHmmss-xxxx in UTC. The suffix keeps two clicks in the same second apart. */
export function newManualRunKey(now: Date, suffix: string): string {
  const stamp = now.toISOString().replace(/[-:T]/g, "").slice(0, 14);
  const tail = suffix.replace(/[^A-Za-z0-9]/g, "").slice(0, 8) || "0000";
  return `manual-${stamp}-${tail}`;
}

/** Statuses a run can be resumed from by sending the SAME run key again (see the Phase A design). */
export const RESUMABLE_STATUSES: readonly RunStatus[] = [
  "partial_serp_failure",
  "stopped_paused",
  "stopped_spend_cap",
  "stopped_serp_cap",
  "rate_limited",
  "failed",
];

/** A run that still says "running" after this long was most likely killed (time limit, crash). */
export const STALE_RUNNING_MS = 15 * 60_000;

export function isResumable(run: { status: RunStatus; startedAt: Date }, now: Date): boolean {
  if (run.status === "running") return now.getTime() - run.startedAt.getTime() > STALE_RUNNING_MS;
  return RESUMABLE_STATUSES.includes(run.status);
}
