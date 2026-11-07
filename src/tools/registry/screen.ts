import { createHash } from "node:crypto";
import { newId } from "@/lib/ids";
import {
  ScreeningDoc,
  TopicDoc,
  type Evidence,
  type RegistryResult,
  type ScreeningRuleId,
  type SourceRef,
  type TopicType,
} from "@/schemas";
import { checkCandidate, type RegistryThresholds } from "./check";
import { normalize } from "./normalize";
import type { RawCandidate, RegistryStore, RegistryTopic } from "./types";

/** Higher wins when the same keyword arrives from several sources with different types. */
const TYPE_PRECEDENCE: TopicType[] = ["customer-question", "regulatory", "trending", "search-console", "evergreen"];
const DAY_MS = 86_400_000;

export type ScreenOrigin = "new" | "revived" | "already_registered" | "label_retry";

export type RegisteredTopic = {
  topicId: string;
  normKey: string;
  displayKeyword: string;
  verdict: RegistryResult;
  /** new/revived: registered now. already_registered: registered earlier in THIS run (resume). label_retry: labelling failed earlier, label again. */
  origin: ScreenOrigin;
};

export type ScreenResult = {
  registered: RegisteredTopic[];
  /** Counts for the run summary (file 03, B15). Keys are stable: found, merged_in_batch, registered, rejected_R2 ... */
  counts: Record<string, number>;
};

export type ScreenArgs = {
  store: RegistryStore;
  siteId: string;
  runId: string;
  candidates: RawCandidate[];
  thresholds: RegistryThresholds & { stopwords: readonly string[] };
  /** pipeline.freshnessWindowDays: trending topics expire this many days after discovery. */
  trendingExpiryDays: number;
  /**
   * Step A5 rule filters, run BEFORE registration so screened-out candidates never enter `topics`.
   * Return an X-rule id to reject the candidate. The screening row keeps verdict "OK" (the registry had no objection)
   * and carries the X rule in `ruleId`.
   */
  prefilter?: (keyword: string) => ScreeningRuleId | null;
  now?: Date;
  makeId?: () => string;
};

type Group = { normKey: string; keyword: string; type: TopicType; clusterKey?: string; sources: SourceRef[]; evidence: Evidence[] };

const bump = (counts: Record<string, number>, key: string, by = 1) => {
  counts[key] = (counts[key] ?? 0) + by;
};

/** Steps A3 and A4 with the R10 write-through: dedupe inside the batch, screen against the registry, register survivors. */
export async function screenAndRegister(args: ScreenArgs): Promise<ScreenResult> {
  const { store, siteId, runId, thresholds } = args;
  const now = args.now ?? new Date();
  const makeId = args.makeId ?? (() => newId("top"));
  const stop = new Set(thresholds.stopwords);
  const counts: Record<string, number> = {};
  bump(counts, "found", args.candidates.length);

  // A3: normalize and merge inside the batch (same normKey = same topic, sources are kept).
  const groups = new Map<string, Group>();
  for (const c of args.candidates) {
    const keyword = c.keyword.replace(/\s+/g, " ").trim();
    const normKey = normalize(keyword, stop);
    if (!normKey) {
      bump(counts, "empty_key");
      continue;
    }
    const g = groups.get(normKey);
    if (!g) {
      groups.set(normKey, {
        normKey,
        keyword,
        type: c.type,
        ...(c.clusterKey ? { clusterKey: c.clusterKey } : {}),
        sources: [c.source],
        evidence: [...(c.evidence ?? [])],
      });
      continue;
    }
    bump(counts, "merged_in_batch");
    if (TYPE_PRECEDENCE.indexOf(c.type) < TYPE_PRECEDENCE.indexOf(g.type)) g.type = c.type;
    g.sources.push(c.source);
    if (c.evidence) g.evidence.push(...c.evidence);
  }

  // A4: screen in order. Survivors join the working list as in-flight topics (rule R7), so later
  // candidates in this batch are also checked against them.
  const working: RegistryTopic[] = await store.loadExisting();
  const registered: RegisteredTopic[] = [];
  const screenings: ScreeningDoc[] = [];
  const screeningFor = (g: Group, r: RegistryResult, passed: boolean): ScreeningDoc =>
    ScreeningDoc.parse({
      _id: `scr_${runId}_${createHash("sha1").update(g.normKey).digest("hex").slice(0, 20)}`,
      siteId,
      runId,
      rawKeyword: g.keyword,
      normKey: g.normKey,
      verdict: r.verdict,
      ruleId: r.ruleId,
      matchedTopicIds: r.matchedTopicIds,
      similarity: r.similarity,
      passed,
      createdAt: now,
    });
  const OK_RESULT: RegistryResult = { verdict: "OK", ruleId: "NONE", matchedTopicIds: [], similarity: null };

  for (const g of groups.values()) {
    const filtered = args.prefilter?.(g.keyword) ?? null;
    if (filtered) {
      bump(counts, `rejected_${filtered}`);
      screenings.push(screeningFor(g, { ...OK_RESULT, ruleId: filtered }, false));
      continue;
    }

    // Same run already registered this keyword: a retried step, or the same keyword reached again from another seed.
    // Either way the new sources are merged (identical ones are skipped), so evidence strength counts every source kind.
    const own = working.find((t) => t.normKey === g.normKey && t.researchRunId === runId);
    if (own) {
      await store.addSources({ id: own._id, sources: g.sources, evidence: g.evidence, at: now });
      const verdict = own.verdict ?? OK_RESULT;
      registered.push({ topicId: own._id, normKey: g.normKey, displayKeyword: g.keyword, verdict, origin: "already_registered" });
      screenings.push(screeningFor(g, verdict, true));
      bump(counts, "already_registered");
      continue;
    }

    // A candidate whose labelling failed earlier is labelled again, not rejected as a duplicate of itself.
    const failedLabel = working.find((t) => t.normKey === g.normKey && t.status === "label_failed");
    if (failedLabel) {
      await store.relabelTopic({ id: failedLabel._id, runId, sources: g.sources, at: now });
      failedLabel.status = "candidate";
      failedLabel.researchRunId = runId;
      registered.push({ topicId: failedLabel._id, normKey: g.normKey, displayKeyword: g.keyword, verdict: OK_RESULT, origin: "label_retry" });
      screenings.push(screeningFor(g, OK_RESULT, true));
      bump(counts, "label_retry");
      continue;
    }

    const result = checkCandidate(
      { normKey: g.normKey, ...(g.clusterKey ? { clusterKey: g.clusterKey } : {}) },
      working,
      thresholds,
      now,
    );

    if (result.verdict === "DUPLICATE" || result.verdict === "NEAR_DUPLICATE" || result.verdict === "COOLDOWN") {
      bump(counts, `rejected_${result.ruleId}`);
      screenings.push(screeningFor(g, result, false));
      continue;
    }

    if (result.verdict === "RESURFACE") {
      const id = result.matchedTopicIds[0];
      const ok = id ? await store.reviveTopic({ id, runId, sources: g.sources, verdict: result, at: now }) : false;
      if (!id || !ok) {
        bump(counts, "revive_conflict");
        screenings.push(screeningFor(g, { ...result, verdict: "DUPLICATE", ruleId: "R2" }, false));
        continue;
      }
      const t = working.find((w) => w._id === id);
      if (t) {
        t.status = "candidate";
        t.researchRunId = runId;
        t.verdict = result;
      }
      registered.push({ topicId: id, normKey: g.normKey, displayKeyword: g.keyword, verdict: result, origin: "revived" });
      screenings.push(screeningFor(g, result, true));
      bump(counts, "resurfaced");
      continue;
    }

    // OK or CANNIBALIZATION_RISK (flagged for a human, but it still enters the pipeline).
    const topicId = makeId();
    const doc = TopicDoc.parse({
      _id: topicId,
      siteId,
      displayKeyword: g.keyword,
      normKey: g.normKey,
      ...(g.clusterKey ? { clusterKey: g.clusterKey } : {}),
      type: g.type,
      sources: g.sources,
      evidence: g.evidence,
      scoreBreakdown: [],
      scoreReasons: [],
      verdict: result,
      status: "candidate",
      statusHistory: [{ from: null, to: "candidate", at: now, by: "system" }],
      timeSensitive: g.type === "trending",
      ...(g.type === "trending" ? { expiresAt: new Date(now.getTime() + args.trendingExpiryDays * DAY_MS) } : {}),
      needsPrimarySource: g.type === "regulatory",
      researchRunId: runId,
      createdAt: now,
      updatedAt: now,
    });
    const outcome = await store.insertTopic(doc);
    if (outcome === "exists") {
      bump(counts, "insert_conflict");
      screenings.push(screeningFor(g, { verdict: "DUPLICATE", ruleId: "R2", matchedTopicIds: [], similarity: 1 }, false));
      continue;
    }
    working.push({
      _id: topicId,
      normKey: g.normKey,
      status: "candidate",
      statusHistory: doc.statusHistory,
      updatedAt: now,
      researchRunId: runId,
      verdict: result,
      ...(g.clusterKey ? { clusterKey: g.clusterKey } : {}),
    });
    registered.push({ topicId, normKey: g.normKey, displayKeyword: g.keyword, verdict: result, origin: "new" });
    screenings.push(screeningFor(g, result, true));
    bump(counts, "registered");
    if (result.verdict === "CANNIBALIZATION_RISK") bump(counts, "cannibalization_flagged");
  }

  await store.recordScreenings(screenings);
  return { registered, counts };
}
