import type { ResearchRunDoc } from "@/schemas";
import { normalize } from "@/tools/registry/normalize";
import type { SerpResponse } from "@/tools/serp/types";
import { candidatesFromSerp, type SeedInput } from "../phase-a/candidates";

const DAY = 86_400_000;
export type Observation = { seed: string; terms: string[] };
export type Signal = { seeds: number; previous?: number };
export type Snapshot = NonNullable<ResearchRunDoc["suggestions"]>;

// Count a query once per seed even if Google returns it in both lists.
// Never compare old cached responses, failed fetches or empty suggestion panels.
export function observe(
  seed: SeedInput,
  res: SerpResponse | undefined | null,
  at: Date,
  stop: Set<string>,
): Observation | null {
  if (!res) return null;
  const age = at.getTime() - res.retrievedAt.getTime();
  if (!Number.isFinite(age) || age < 0 || age > 2 * DAY) return null;
  const terms = candidatesFromSerp(seed, res, at)
    .slice(1)
    .map((c) => normalize(c.keyword, stop))
    .filter(Boolean);
  return terms.length
    ? { seed: seed.phrase, terms: [...new Set(terms)].sort().slice(0, 50) }
    : null;
}

export function snapshot(observations: Observation[]): Snapshot {
  const seeds = new Map(observations.map((o) => [o.seed, o.terms]));
  const counts = new Map<string, number>();
  for (const terms of seeds.values()) {
    for (const term of new Set(terms)) counts.set(term, (counts.get(term) ?? 0) + 1);
  }
  return {
    seeds: [...seeds.keys()].sort(),
    counts: [...counts].map(([term, count]) => ({ term, count })),
  };
}

export function compare(current: Snapshot, prior?: Snapshot): Map<string, Signal> {
  const comparable = prior && JSON.stringify(prior.seeds) === JSON.stringify(current.seeds);
  const previous = comparable ? new Map(prior.counts.map((c) => [c.term, c.count])) : null;
  return new Map(
    current.counts.map(({ term, count }) => [
      term,
      { seeds: count, ...(previous ? { previous: previous.get(term) ?? 0 } : {}) },
    ]),
  );
}
