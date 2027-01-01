import { weeklyRunKey } from "./run-key";
import { compare, observe, snapshot, type Observation, type Signal, type Snapshot } from "../scoring/signals";
import { newId } from "@/lib/ids";
import { configVersions } from "@/lib/config/engine-1";
import type { ResearchRunDoc, RunStatus, TopicDoc } from "@/schemas";
import { runStatusForBudgetReason, type BudgetReason } from "@/tools/serp/gateway";
import { screenAndRegister } from "@/tools/registry/screen";
import type { RawCandidate } from "@/tools/registry/types";
import { LabelStop, labelBatch } from "../labelling/label";
import { clusterOf, currentQuery, evidenceTargets, isShortlistable, scoreTopic, selectShortlist } from "../scoring/score";
import { candidatesFromFeed, candidatesFromSerp, candidatesFromSitemap } from "./candidates";
import { evidenceFromSerp } from "./evidence";
import type { DepsFactory, PhaseADeps, StepApi } from "./ports";
import { matchAllowTerms, ruleFilter } from "./rule-filters";
import { normalize } from "@/tools/registry/normalize";
import { addDiscoverySignals, discover, planProbes, propose, type Probe } from "./discovery";

const DAY_MS = 86_400_000;
/** Candidates untouched for this long become `expired`, so one failed run cannot block a keyword forever. */
export const STALE_CANDIDATE_DAYS = 10;

export type PhaseAParams = {
  runKey: string;
  trigger: "schedule" | "manual";
  /** Limits for a first test run. Defaults come from config. */
  maxSeeds?: number;
  evidenceTopN?: number;
  shortlistSize?: number;
  /** Local runner only (not serialisable through events): Search Console rows, keyword lists. */
  extraCandidates?: RawCandidate[];
};

export type PhaseAResult =
  | { outcome: "skipped"; reason: "paused" | "spend_cap"; detail?: string }
  | { outcome: "already_done"; runId: string; runKey: string; status: RunStatus }
  | { outcome: "finished"; runId: string; runKey: string; status: RunStatus; resumed: boolean };

type Stop = { stop?: Extract<RunStatus, "stopped_paused" | "stopped_spend_cap" | "rate_limited"> };

const chunk = <T>(a: T[], n: number): T[][] => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, (i + 1) * n));

function screenArgs(d: PhaseADeps, runId: string, candidates: RawCandidate[]) {
  const { thresholds } = d.config;
  return {
    store: d.store,
    siteId: d.config.site.siteId,
    runId,
    candidates,
    thresholds: thresholds.registry,
    trendingExpiryDays: thresholds.pipeline.freshnessWindowDays,
    prefilter: (keyword: string) => ruleFilter(keyword, d.config),
    now: d.now(),
  };
}

/**
 * Engine 1, Phase A (file 03, B5): collect, screen, filter, label, evidence, score, shortlist.
 * One code path for Inngest and the local runner. Every step is idempotent: the database, not the step
 * results, is the source of truth, so a retried step or a resumed run never creates duplicates.
 */
export async function runPhaseA(makeDeps: DepsFactory, steps: StepApi, params: PhaseAParams): Promise<PhaseAResult> {
  // ---- A1: pause, spend, janitor, run row ----------------------------------------------------------
  type Started =
    | { kind: "skip"; reason: "paused" | "spend_cap"; detail?: string }
    | { kind: "done"; runId: string; status: RunStatus }
    | { kind: "go"; runId: string; resumed: boolean };
  const started = await steps.run("start", async (): Promise<Started> => {
    const d = await makeDeps();
    if (await d.isPaused()) return { kind: "skip", reason: "paused" };
    const spend = await d.spend.canStartBatch();
    if (!spend.ok) return { kind: "skip", reason: "spend_cap", detail: spend.status.reason };
    const now = d.now();
    await d.store.expireStaleCandidates(new Date(now.getTime() - STALE_CANDIDATE_DAYS * DAY_MS), now);
    const { run, created } = await d.store.startRun({
      siteId: d.config.site.siteId,
      runKey: params.runKey,
      trigger: params.trigger,
      configVersions: configVersions(d.config),
      now,
      id: newId("run"),
    });
    if (!created && (run.status === "completed" || run.status === "completed_with_errors")) {
      return { kind: "done", runId: run._id, status: run.status };
    }
    if (created && params.maxSeeds !== undefined) await d.store.patchRun(run._id, { discovery: [] });
    if (!created) await d.store.patchRun(run._id, { status: "running" });
    return { kind: "go", runId: run._id, resumed: !created };
  });
  if (started.kind === "skip") return { outcome: "skipped", reason: started.reason, ...(started.detail ? { detail: started.detail } : {}) };
  if (started.kind === "done") return { outcome: "already_done", runId: started.runId, runKey: params.runKey, status: started.status };
  const { runId, resumed } = started;

  let hardStop: Stop["stop"];
  let serpStatus: RunStatus | null = null;
  /** True when some SERP query failed without tripping the breaker. The run then ends resumable, never `completed`. */
  let serpGaps = false;
  const stopped = () => hardStop !== undefined;
  const noteSerp = (reason: BudgetReason | null) => {
    if (reason && !serpStatus) serpStatus = runStatusForBudgetReason(reason);
  };
  /** Pause check at the top of every step that does work. */
  const pausedNow = async (d: PhaseADeps): Promise<Stop> => ((await d.isPaused()) ? { stop: "stopped_paused" } : {});

  const cfgNow = (await steps.run("plan", async () => {
    const { config } = await makeDeps();
    const p = config.thresholds.pipeline;
    const evidenceTopN = params.evidenceTopN ?? p.evidenceTopN;
    return {
      seedCount: Math.min(params.maxSeeds ?? config.seeds.seeds.length, config.seeds.seeds.length),
      expansionLimit: params.maxSeeds === undefined ? config.seeds.expansion?.maxQueries ?? 0 : 0,
      batchSize: config.limits.serp.batchSize,
      labelBatchSize: p.labelBatchSize,
      evidenceTopN,
      shortlistSize: Math.min(params.shortlistSize ?? p.shortlistSize, evidenceTopN),
      minGapMs: Math.ceil(config.limits.spacing.minGapSeconds * 1000),
      gapMs: config.limits.serp.gapMs,
    };
  }));

  const observations: Observation[] = [];
  const proposals: Probe[] = [];
  const expanded: Observation[] = [];
  let weekly: Snapshot | undefined;
  let signals = new Map<string, Signal>();
  try {
    // ---- A2 to A5: seed expansion, screen, filter, register ---------------------------------------
    const seedBatches = chunk(Array.from({ length: cfgNow.seedCount }, (_, i) => i), cfgNow.batchSize);
    for (const [i, indexes] of seedBatches.entries()) {
      if (stopped()) break;
      const useSerp = serpStatus === null;
      const r = await steps.run(`collect-seeds-${i}`, async (): Promise<Stop & { observations?: Observation[]; proposals?: Probe[]; live: number; failed: number; stoppedBy: BudgetReason | null }> => {
        const d = await makeDeps();
        const paused = await pausedNow(d);
        if (paused.stop) return { ...paused, live: 0, failed: 0, stoppedBy: null };
        const seeds = indexes.flatMap((ix) => {
          const s = d.config.seeds.seeds[ix];
          return s ? [{ phrase: s.phrase, type: s.type, priority: s.priority }] : [];
        });
        const batch = useSerp
          ? await d.serp.runBatch(runId, seeds.map((s) => ({ query: s.phrase, tier: "p1_seed" as const, ttlKind: "seed" as const })))
          : { entries: [], stoppedBy: null };
        const byQuery = new Map(batch.entries.map((e) => [e.query, e.response]));
        const stopwords = new Set(d.config.thresholds.registry.stopwords);
        const candidates = seeds.flatMap((s) => candidatesFromSerp(s, byQuery.get(s.phrase) ?? null, d.now()));
        await screenAndRegister(screenArgs(d, runId, candidates));
        return {
          observations: seeds.flatMap(s => observe(s, byQuery.get(s.phrase), d.now(), stopwords) ?? []),
          proposals: cfgNow.expansionLimit ? seeds.flatMap(s => propose(s, byQuery.get(s.phrase), d.config, d.now())) : [],
          live: batch.entries.filter((e) => e.response && !e.fromCache).length,
          failed: batch.entries.filter((e) => !e.response).length,
          stoppedBy: batch.stoppedBy,
        };
      });
      if (r.stop) hardStop = r.stop;
      observations.push(...(r.observations ?? []));
      proposals.push(...(r.proposals ?? []));
      if (r.failed > 0) serpGaps = true;
      noteSerp(r.stoppedBy);
      if (!stopped() && r.live > 0 && i < seedBatches.length - 1) await steps.sleep(`gap-seeds-${i}`, cfgNow.gapMs);
    }

    if (observations.length && !serpGaps && !serpStatus && !stopped()) {
      const current = snapshot(observations);
      const previous = await steps.run("suggestion-baseline", async () => {
        const d = await makeDeps();
        const run = await d.store.getRun(runId);
        if (!run || run.runKey !== weeklyRunKey(run.startedAt) || run.trigger !== "schedule") return null;
        const prior = await d.store.getRunByKey(weeklyRunKey(new Date(run.startedAt.getTime() - 7 * DAY_MS)));
        if (!prior || prior.trigger !== "schedule" || !["completed", "completed_with_errors"].includes(prior.status)) return null;
        if (["seeds", "site", "thresholds"].some(k => prior.configVersions[k] !== run.configVersions[k])) return null;
        return prior.suggestions ?? null;
      });
      signals = compare(current, previous ?? undefined);
      if (params.runKey.startsWith("weekly-")) weekly = current;
    }

    // Optional second hop. Never follow its children again, or compare them
    // with the fixed weekly panel. A small run keeps its original call budget.
    if (cfgNow.expansionLimit && !stopped() && !serpStatus && !serpGaps) {
      type Plan = NonNullable<ResearchRunDoc["discovery"]>;
      let plan = await steps.run("plan-discovery", async (): Promise<Plan> => {
        const d = await makeDeps();
        const run = await d.store.getRun(runId);
        if (!run || run.configVersions.seeds !== d.config.seeds.version) return [];
        if (run.discovery) return run.discovery;
        const probes = planProbes(d.config, run.startedAt, proposals, signals);
        await d.store.patchRun(runId, { discovery: probes });
        return probes;
      });
      const pending = plan.filter(p => !p.result);
      for (const [i, group] of chunk(pending, cfgNow.batchSize).entries()) {
        await steps.sleep(`gap-discovery-${i}`, cfgNow.gapMs);
        const r = await steps.run(`discover-${i}`, async () => {
          const d = await makeDeps();
          if (await d.isPaused()) return { kind: "paused" as const };
          const capacity = await d.serp.expansionCapacity(runId, cfgNow.expansionLimit, cfgNow.evidenceTopN);
          if (!capacity) return { kind: "reserved" as const };
          const batch = await d.serp.runBatch(runId, group.slice(0, capacity).map(p => ({
            query: p.query, tier: "p3_paa" as const, ttlKind: "trending" as const,
          })), { stopOnFailure: true });
          const stopwords = new Set(d.config.thresholds.registry.stopwords);
          const candidates: RawCandidate[] = [];
          const completed = new Map<string, Plan[number]["result"]>();
          for (const entry of batch.entries) {
            const probe = group.find(p => p.query === entry.query);
            if (!probe || !entry.response) continue;
            const children = discover(probe, entry.response, d.config, d.now());
            candidates.push(...children);
            completed.set(entry.query, { retrievedMs: entry.response.retrievedAt.getTime(), terms: children.map(c => normalize(c.keyword, stopwords)) });
          }
          if (candidates.length) await screenAndRegister(screenArgs(d, runId, candidates));
          const saved = plan.map(p => completed.has(p.query) ? { ...p, result: completed.get(p.query) } : p);
          await d.store.patchRun(runId, { discovery: saved });
          return { kind: "searched" as const, saved, stop: batch.stoppedBy,
            failed: batch.entries.some(e => !e.response) };
        });
        if (r.kind === "paused") hardStop = "stopped_paused";
        if (r.kind !== "searched") break;
        plan = r.saved;
        noteSerp(r.stop);
        if (r.failed) serpGaps = true;
        if (r.stop || r.failed) break;
      }
      if (plan.length && !stopped()) {
        const now = await steps.run("discovery-time", async () => (await makeDeps()).now().getTime());
        for (const { root, result } of plan) {
          if (result && result.retrievedMs <= now && now - result.retrievedMs <= 2 * DAY_MS)
            expanded.push({ seed: root, terms: result.terms });
        }
        addDiscoverySignals(signals, expanded);
      }
    }

    // ---- A2 (other sources): competitor sitemaps, feeds, imported rows -----------------------------
    if (!stopped()) {
      const r = await steps.run("collect-sources", async (): Promise<Stop & { found: number; errors: number }> => {
        const d = await makeDeps();
        const paused = await pausedNow(d);
        if (paused.stop) return { ...paused, found: 0, errors: 0 };
        const candidates: RawCandidate[] = [...(params.extraCandidates ?? [])];
        let errors = 0;
        const fresh = d.config.thresholds.pipeline.freshnessWindowDays;
        const fail = async (step: string, err: unknown) => {
          errors++;
          await d.store.addRunError(runId, { step, message: (err instanceof Error ? err.message : "unknown error").slice(0, 300), at: d.now() });
        };
        if (d.readers) {
          for (const c of d.config.competitors.competitors) {
            for (const url of c.sitemapUrls) {
              try {
                candidates.push(...candidatesFromSitemap(await d.readers.sitemap.readSitemap(url), c.name, d.now(), fresh));
              } catch (e) {
                await fail(`sitemap:${c.name}`, e);
              }
            }
          }
          for (const f of d.config.feeds.sources) {
            try {
              candidates.push(...candidatesFromFeed(await d.readers.feeds.readFeed(f.url), f, d.now(), fresh));
            } catch (e) {
              await fail(`feed:${f.id}`, e);
            }
          }
        }
        if (candidates.length > 0) await screenAndRegister(screenArgs(d, runId, candidates));
        return { found: candidates.length, errors };
      });
      if (r.stop) hardStop = r.stop;
    }

    // ---- A6: label with Luna --------------------------------------------------------------------
    if (!stopped()) {
      for (let i = 0; i < 200 && !stopped(); i++) {
        if (i > 0) await steps.sleep(`label-gap-${i}`, cfgNow.minGapMs);
        const r = await steps.run(`label-${i}`, async (): Promise<Stop & { done: boolean }> => {
          const d = await makeDeps();
          const paused = await pausedNow(d);
          if (paused.stop) return { ...paused, done: true };
          const todo = (await d.store.topicsForRun(runId))
            .filter((t) => t.status === "candidate" && t.relevance === undefined)
            .slice(0, cfgNow.labelBatchSize);
          if (todo.length === 0) return { done: true };
          try {
            const out = await labelBatch(
              {
                model: d.model,
                ceiling: d.config.limits.modelCalls.e1_label,
                audience: d.config.site.audienceSummary,
                services: d.config.servicesMap.services.map((s) => s.name),
                runId,
              },
              todo.map((t) => ({ topicId: t._id, keyword: t.displayKeyword })),
            );
            const allow = Object.fromEntries(todo.map((t) => [t._id, matchAllowTerms(t.displayKeyword, d.config.servicesMap.services).matched]));
            await d.store.saveLabels(out.labelled, allow, d.now());
            if (out.failed.length) await d.store.markLabelFailed(out.failed, d.now(), "labelling failed after retry");
            for (const e of out.errors) await d.store.addRunError(runId, { step: "label", message: e, at: d.now() });
            return { done: false };
          } catch (e) {
            if (e instanceof LabelStop) {
              await d.store.addRunError(runId, { step: "label", message: e.message.slice(0, 300), at: d.now() });
              return { stop: e.status, done: true };
            }
            throw e;
          }
        });
        if (r.stop) hardStop = r.stop;
        if (r.done) break;
      }
    }

    // ---- A7: evidence for the top N ---------------------------------------------------------------
    if (!stopped() && serpStatus === null) {
      const targets = await steps.run("evidence-targets", async () => {
        const d = await makeDeps();
        const cfg = d.config.thresholds.scoring;
        // Rank the top N by provisional score, then keep only those still unmeasured. On a resume the topics
        // that already have evidence (or are already shortlisted) are included in the ranking but not fetched
        // again, so a resume fills the gaps and never reaches past the original top N.
        const now = d.now();
        const ranked = (await d.store.topicsForRun(runId))
          .filter((t) => (t.status === "candidate" || t.status === "shortlisted") && isShortlistable(t) && currentQuery(t, now))
          .map((t) => ({
            id: t._id,
            cluster: clusterOf(t),
            displayKeyword: t.displayKeyword,
            relevance: t.relevance,
            score: scoreTopic(t, cfg, { assumeCompetition: 0.5, signal: signals.get(t.normKey) }).score,
            measured: t.competitionProxy !== undefined,
          }));
        return evidenceTargets(ranked, cfgNow.evidenceTopN);
      });
      for (const [i, ids] of chunk(targets, cfgNow.batchSize).entries()) {
        if (stopped() || serpStatus !== null) break;
        const r = await steps.run(`evidence-${i}`, async (): Promise<Stop & { saved: number; failed: number; stoppedBy: BudgetReason | null; live: number }> => {
          const d = await makeDeps();
          const paused = await pausedNow(d);
          if (paused.stop) return { ...paused, saved: 0, failed: 0, stoppedBy: null, live: 0 };
          const byId = new Map((await d.store.topicsForRun(runId)).map((t) => [t._id, t]));
          const topics = ids.flatMap((id) => byId.get(id) ?? []);
          const batch = await d.serp.runBatch(runId, topics.map((t) => ({ query: t.displayKeyword, tier: "p2_evidence" as const, ttlKind: "evidence" as const })));
          const byQuery = new Map(batch.entries.map((e) => [e.query, e.response]));
          let saved = 0;
          let failed = 0;
          for (const t of topics) {
            const res = byQuery.get(t.displayKeyword);
            if (!res) {
              failed++;
              continue;
            }
            const ev = evidenceFromSerp(res, d.config.heavyDomains.domains, d.config.thresholds.scoring.competitionTopResults);
            await d.store.saveEvidence(t._id, ev.evidence, ev.competitionProxy, d.now());
            saved++;
          }
          return { saved, failed, stoppedBy: batch.stoppedBy, live: batch.entries.filter((e) => e.response && !e.fromCache).length };
        });
        if (r.stop) hardStop = r.stop;
        // A failed query must not stop later batches (only a breaker or cap does, via serpStatus); it only marks the run incomplete.
        if (r.failed > 0) serpGaps = true;
        noteSerp(r.stoppedBy);
        if (!stopped() && r.live > 0 && i < chunk(targets, cfgNow.batchSize).length - 1) await steps.sleep(`gap-evidence-${i}`, cfgNow.gapMs);
      }
    }

    // ---- A8 and A9: score and shortlist (runs even after a SERP stop: partial is better than nothing) ----
    if (!stopped()) {
      await steps.run("score-shortlist", async () => {
        const d = await makeDeps();
        const cfg = d.config.thresholds.scoring;
        const topics = (await d.store.topicsForRun(runId)).filter(
          (t): t is TopicDoc & { relevance: number } => (t.status === "candidate" || t.status === "shortlisted") && t.relevance !== undefined,
        );
        const scored = topics.map((t) => ({ t, ...scoreTopic(t, cfg, { signal: signals.get(t.normKey) }) }));
        await d.store.saveScores(scored.map((s) => ({ id: s.t._id, score: s.score, breakdown: s.breakdown, reasons: s.reasons })), d.now());
        const now = d.now();
        const eligible = scored
          .filter(({ t }) => isShortlistable(t) && currentQuery(t, now) && t.competitionProxy !== undefined)
          .map((s) => ({
            id: s.t._id,
            score: s.score,
            relevance: s.t.relevance,
            displayKeyword: s.t.displayKeyword,
            measured: s.t.competitionProxy !== undefined,
            cluster: clusterOf(s.t),
          }));
        // A smaller measured list is preferable to filling empty slots with guesses.
        const ids = selectShortlist(eligible, cfgNow.shortlistSize);
        await d.store.applyShortlist(runId, ids, d.now());
        return { scored: scored.length, shortlisted: ids.length };
      });
    }
  } catch (err) {
    await steps.run("mark-failed", async () => {
      const d = await makeDeps();
      await d.store.addRunError(runId, { step: "pipeline", message: (err instanceof Error ? err.message : "unknown error").slice(0, 300), at: d.now() });
      await d.store.patchRun(runId, { status: "failed", endedAt: d.now() });
    });
    throw err;
  }

  // ---- A9: run summary ---------------------------------------------------------------------------
  const status = await steps.run("finish", async () => {
    const d = await makeDeps();
    const [counts, byTier, credits, usage, run] = await Promise.all([
      d.store.runCounts(runId),
      d.serpUsage.creditsByTier(runId),
      d.serpUsage.creditsUsed({ runId }),
      d.usage.runUsage(runId),
      d.store.getRun(runId),
    ]);
    const final: RunStatus =
      hardStop ?? serpStatus ?? (serpGaps ? "partial_serp_failure" : (run?.errors.length ?? 0) > 0 ? "completed_with_errors" : "completed");
    counts["discoverySearches"] = expanded.length;
    counts["discoverySuggestions"] = new Set(expanded.flatMap(o => o.terms)).size;
    await d.store.patchRun(runId, {
      ...(weekly ? { suggestions: weekly } : {}),
      status: final,
      endedAt: d.now(),
      counts,
      serpCallsUsed: credits,
      serpCallsByTier: byTier,
      modelCalls: usage.calls,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      estimatedCostUsd: usage.costUsd,
    });
    return final;
  });
  return { outcome: "finished", runId, runKey: params.runKey, status, resumed };
}

