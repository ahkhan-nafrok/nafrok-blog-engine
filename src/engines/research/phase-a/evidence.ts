import type { Evidence, TopicDoc } from "@/schemas";
import type { SerpResponse } from "@/tools/serp/types";

export const COMPETITION_METHOD = "heavy domains among the top results (proxy, not measured keyword difficulty)";

const bare = (d: string) => d.toLowerCase().replace(/^www\./, "");

export function isHeavy(domain: string, heavy: readonly string[]): boolean {
  const d = bare(domain);
  return heavy.some((h) => d === h || d.endsWith(`.${h}`));
}

/**
 * Step A7 evidence for one topic from its SERP. Everything stored here is a fact from the SERP with its source and date.
 * The competition proxy is the share of NON-heavy domains among the top results; domains we could not read count as non-heavy.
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
  if (top.length === 0) return { evidence, competitionProxy: undefined };
  const heavyCount = top.filter((r) => isHeavy(r.domain, heavyDomains)).length;
  return {
    evidence,
    competitionProxy: { value: 1 - heavyCount / top.length, method: COMPETITION_METHOD, heavyDomainCount: heavyCount },
  };
}
