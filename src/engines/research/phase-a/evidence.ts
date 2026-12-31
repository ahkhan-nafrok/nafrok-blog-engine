import type { Evidence, TopicDoc } from "@/schemas";
import type { SerpResponse } from "@/tools/serp/types";

export const COMPETITION_METHOD = "readable non-heavy results out of the requested sample (competition proxy)";

const bare = (d: string) => d.trim().toLowerCase().replace(/^www\./, "");

export function isHeavy(domain: string, heavy: readonly string[]): boolean {
  const d = bare(domain);
  return heavy.some((h) => d === h || d.endsWith(`.${h}`));
}

/**
 * Step A7 evidence for one topic from its SERP. Everything stored here is a fact from the SERP with its source and date.
 * Unreadable or missing results never earn opportunity points.
 */
export function evidenceFromSerp(
  res: SerpResponse,
  heavyDomains: readonly string[],
  topResults: number,
): { evidence: Evidence[]; competitionProxy: TopicDoc["competitionProxy"] } {
  const top = res.organicResults.slice(0, topResults);
  const known = [...new Set(top.map((r) => bare(r.domain)).filter((d) => d && d !== "unknown"))];
  const source = `SERP "${res.query}" (${res.country}/${res.language})`;
  const evidence: Evidence[] = [
    { kind: "serp_top_domains", value: (known.join(", ") || "none readable").slice(0, 400), source, retrievedAt: res.retrievedAt },
    { kind: "serp_features", value: res.features.join(", ").slice(0, 200) || "none", source, retrievedAt: res.retrievedAt },
  ];
  if (!known.length) return { evidence, competitionProxy: undefined };
  const heavyCount = top.filter((r) => isHeavy(r.domain, heavyDomains)).length;
  const opportunities = top.filter(r => known.includes(bare(r.domain)) && !isHeavy(r.domain, heavyDomains)).length;
  return {
    evidence,
    competitionProxy: { value: opportunities / topResults, method: COMPETITION_METHOD, heavyDomainCount: heavyCount },
  };
}
