import type { Engine1Config } from "@/schemas/config";
import { normalize } from "@/tools/registry/normalize";
import type { SerpResponse } from "@/tools/serp/types";
import { findInjection } from "@/tools/text/untrusted";
import { buyerTask, currentQuery } from "../scoring/score";
import type { Observation, Signal } from "../scoring/signals";
import { candidatesFromSerp, type SeedInput } from "./candidates";
import { matchAllowTerms, ruleFilter } from "./rule-filters";

export type Probe = { query: string; root: string; priority: number };
const DAY = 86_400_000;
const week = (at: Date) => Math.floor((at.getTime() + 3 * DAY) / (7 * DAY));

// Only re-query bounded, relevant search phrases. A generated probe is not a topic.
function useful(query: string, cfg: Engine1Config, at: Date) {
  return (
    query.length <= 150 &&
    query.split(/\s+/).length >= 3 &&
    !/[<>@]|https?:|www\.|\b(?:login|sign in|jobs?|download|tutorial|definition|meaning|exam|course|pdf)\b|\d{8}/i.test(
      query,
    ) &&
    !findInjection(query) &&
    !ruleFilter(query, cfg) &&
    currentQuery({ displayKeyword: query }, at) &&
    matchAllowTerms(query, cfg.servicesMap.services).matched
  );
}

function suggestions(
  seed: SeedInput,
  result: SerpResponse | undefined | null,
  cfg: Engine1Config,
  at: Date,
) {
  if (!result) return [];
  const age = at.getTime() - result.retrievedAt.getTime();
  if (!Number.isFinite(age) || age < 0 || age > 2 * DAY) return [];
  const stop = new Set(cfg.thresholds.registry.stopwords);
  const seen = new Set(cfg.seeds.seeds.map((s) => normalize(s.phrase, stop)));
  seen.add(normalize(seed.phrase, stop));
  return candidatesFromSerp(seed, result, result.retrievedAt)
    .slice(1)
    .filter((c) => {
      const key = normalize(c.keyword, stop);
      if (seen.has(key) || !useful(c.keyword, cfg, at)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => Number(!!buyerTask(b.keyword)) - Number(!!buyerTask(a.keyword)));
}

export function propose(
  seed: SeedInput,
  result: SerpResponse | undefined | null,
  cfg: Engine1Config,
  at: Date,
): Probe[] {
  return suggestions(seed, result, cfg, at)
    .slice(0, 5)
    .map((c) => ({
      query: c.keyword,
      root: seed.phrase,
      priority: seed.priority,
    }));
}

// Rotate industry questions on Mondays UTC. Keep the fixed panel unchanged so
// historical comparisons measure the same input set, even when GSC is empty.
export function planProbes(
  cfg: Engine1Config,
  at: Date,
  proposals: Probe[],
  signals: Map<string, Signal>,
): Probe[] {
  const options = cfg.seeds.expansion;
  if (!options?.maxQueries) return [];
  const limit = options.maxQueries;
  const stop = new Set(cfg.thresholds.registry.stopwords);
  const seen = new Set(cfg.seeds.seeds.map((s) => normalize(s.phrase, stop)));
  const roots = new Set<string>();
  const plan: Probe[] = [];
  function add(probe: Probe) {
    const key = normalize(probe.query, stop);
    if (plan.length >= limit || seen.has(key) || roots.has(probe.root)) return;
    seen.add(key);
    roots.add(probe.root);
    plan.push(probe);
  }
  const turn = week(at);
  for (const market of options.markets) {
    const query = market[turn % market.length];
    if (query && useful(query, cfg, at)) add({ query, root: query, priority: 3 });
  }
  // Prefer rising, independently repeated suggestions, then actionable searches.
  // Rotate equal candidates to give different seeds a chance each week.
  const ranked = proposals
    .map((probe, i) => {
      const signal = signals.get(normalize(probe.query, stop));
      const count = signal?.seeds ?? 0;
      const rising = count >= 2 && signal?.previous !== undefined && count > signal.previous;
      return {
        probe,
        rising,
        count,
        task: !!buyerTask(probe.query),
        order: (i + turn * 7) % proposals.length,
      };
    })
    .sort(
      (a, b) =>
        Number(b.rising) - Number(a.rising) ||
        b.count - a.count ||
        Number(b.task) - Number(a.task) ||
        a.order - b.order,
    );
  for (const { probe } of ranked) add(probe);
  return plan;
}

export function discover(
  probe: Probe,
  result: SerpResponse | undefined | null,
  cfg: Engine1Config,
  at: Date,
) {
  const stop = new Set(cfg.thresholds.registry.stopwords);
  const root = normalize(probe.root, stop);
  return suggestions(
    { phrase: probe.query, type: "evergreen", priority: probe.priority },
    result,
    cfg,
    at,
  )
    .filter((c) => normalize(c.keyword, stop) !== root)
    .slice(0, 3)
    .map((c) => ({
      ...c,
      source: {
        ...c.source,
        seedPhrase: probe.root,
        name: c.source.name + " via “" + probe.query + "”",
      },
    }));
}

// No week-over-week boost for a changing panel. Never let a second hop inflate
// an existing fixed-panel signal or count the same root twice.
export function addDiscoverySignals(signals: Map<string, Signal>, observations: Observation[]) {
  const roots = new Map<string, Set<string>>();
  for (const { seed, terms } of observations)
    for (const term of terms) {
      const group = roots.get(term) ?? new Set<string>();
      group.add(seed);
      roots.set(term, group);
    }
  for (const [term, group] of roots) {
    if (!signals.has(term)) signals.set(term, { seeds: group.size });
  }
}
