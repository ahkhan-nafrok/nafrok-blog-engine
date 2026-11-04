import type { RegistryResult, TopicDoc } from "@/schemas";
import { jaccard } from "./similarity";

export type ExistingTopic = Pick<
  TopicDoc,
  "_id" | "normKey" | "slug" | "clusterKey" | "intent" | "status" | "statusHistory" | "updatedAt"
>;
export type Candidate = { normKey: string; slug?: string; clusterKey?: string; intent?: string };
export type RegistryThresholds = {
  nearDuplicateMin: number;
  cannibalizationMin: number;
  rejectedCooldownDays: number;
  deferredResurfaceDays: number;
};

const DAY_MS = 86_400_000;

function kindOf(s: TopicDoc["status"]): "live" | "rejected" | "deferred" | "expired" {
  switch (s) {
    case "candidate":
    case "label_failed":
    case "shortlisted":
    case "approved":
    case "brief_ready":
    case "queued":
    case "written":
    case "published":
      return "live";
    case "rejected":
      return "rejected";
    case "deferred":
      return "deferred";
    case "expired":
      return "expired";
    default:
      throw new Error(`Unhandled status ${String(s satisfies never)}`);
  }
}

export function checkCandidate(
  c: Candidate,
  existing: ExistingTopic[],
  t: RegistryThresholds,
  now: Date = new Date(),
): RegistryResult {
  if (!c.normKey) throw new Error("EMPTY_NORM_KEY");
  const exact: string[] = [];
  const slug: string[] = [];
  const near: string[] = [];
  const cooldown: string[] = [];
  const revive: string[] = [];
  const cannibal: string[] = [];
  let maxSim = 0;

  for (const e of existing) {
    const same = e.normKey === c.normKey;
    const sim = same ? 1 : jaccard(c.normKey, e.normKey);
    const kind = kindOf(e.status);

    if (kind === "live") {
      if (same) { exact.push(e._id); maxSim = 1; continue; }
      if (c.slug && e.slug === c.slug) { slug.push(e._id); continue; }
      if (sim >= t.nearDuplicateMin) { near.push(e._id); maxSim = Math.max(maxSim, sim); continue; }
      const sameClusterIntent =
        (e.status === "written" || e.status === "published") &&
        !!c.clusterKey && c.clusterKey === e.clusterKey &&
        !!c.intent && c.intent === e.intent;
      if (sim >= t.cannibalizationMin || sameClusterIntent) {
        cannibal.push(e._id);
        maxSim = Math.max(maxSim, sim);
      }
      continue;
    }

    if (sim < t.nearDuplicateMin) continue;
    const last = e.statusHistory.at(-1)?.at ?? e.updatedAt;
    const ageDays = (now.getTime() - last.getTime()) / DAY_MS;
    const windowDays =
      kind === "rejected" ? t.rejectedCooldownDays : kind === "deferred" ? t.deferredResurfaceDays : 0;
    if (ageDays < windowDays) { cooldown.push(e._id); maxSim = Math.max(maxSim, sim); }
    else if (same) revive.push(e._id);
  }

  const res = (verdict: RegistryResult["verdict"], ruleId: RegistryResult["ruleId"], ids: string[]): RegistryResult => ({
    verdict, ruleId, matchedTopicIds: ids, similarity: maxSim > 0 ? maxSim : null,
  });
  if (exact.length) return res("DUPLICATE", "R2", exact);
  if (slug.length) return res("DUPLICATE", "R3", slug);
  if (near.length) return res("NEAR_DUPLICATE", "R4", near);
  if (cooldown.length) return res("COOLDOWN", "R6", cooldown);
  if (revive.length) return res("RESURFACE", "R6", revive);
  if (cannibal.length) return res("CANNIBALIZATION_RISK", "R5", cannibal);
  return res("OK", "NONE", []);
}