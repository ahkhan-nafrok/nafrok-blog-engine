import type { PublishDeps } from "./deps";

export type DueItem = { articleId: string; mode: "now" | "scheduled"; /** Part of the event id, so one approval is requested once per 10-minute window. */ approvalAtMs: number };

/**
 * What the 10-minute sweeper should ask to be published: scheduled posts whose time has come, and posts whose publish
 * run died. Nothing is returned while Engine 4 is paused or switched off.
 */
export async function findDuePublishes(deps: Pick<PublishDeps, "states" | "settings" | "config" | "now">): Promise<{ skipped?: "paused" | "disabled"; items: DueItem[] }> {
  const siteId = deps.config.site.siteId;
  if (!deps.config.limits.enabled) return { skipped: "disabled", items: [] };
  if (await deps.settings.isPaused(siteId)) return { skipped: "paused", items: [] };
  const now = deps.now();
  const batch = deps.config.limits.publish.sweepBatch;
  const lease = deps.config.limits.publish.leaseMinutes * 60_000;
  const due = await deps.states.listDue(siteId, now, batch);
  const stale = await deps.states.listStalePublishing(siteId, new Date(now.getTime() - lease), batch);
  // Runs that died come first: they hold an article that nothing else can move, and due posts wait in line anyway.
  const items: DueItem[] = [
    ...stale.map((d) => ({ articleId: d.articleId, mode: "now" as const, approvalAtMs: d.approval?.at.getTime() ?? 0 })),
    ...due.map((d) => ({ articleId: d.articleId, mode: "scheduled" as const, approvalAtMs: d.approval?.at.getTime() ?? 0 })),
  ];
  return { items: items.slice(0, batch) };
}
