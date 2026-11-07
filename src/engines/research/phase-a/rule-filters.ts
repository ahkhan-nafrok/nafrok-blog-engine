import type { Engine1Config } from "@/schemas/config";
import type { ScreeningRuleId } from "@/schemas";

/** Lowercase, letters and digits only, single spaces. Used for whole-word phrase matching. */
export function words(s: string): string {
  return s.toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/** True when `phrase` appears in `text` as whole words ("erp" does not match "terp"). */
export function hasPhrase(text: string, phrase: string): boolean {
  const p = words(phrase);
  return p.length > 0 && ` ${words(text)} `.includes(` ${p} `);
}

export type FilterConfig = Pick<Engine1Config, "exclusions" | "servicesMap" | "site">;

/**
 * Step A5. Returns the rule that rejects a keyword, or null.
 * X1 exclusions (blocked terms and topics), X2 deny terms, X3 script (English only: mostly non-Latin letters are rejected).
 * X4 (geography) needs a list in config and is not active yet.
 * Matching is whole-word and exact: "job" does not match a blocked term "jobs". Add both forms if you want both.
 */
export function ruleFilter(keyword: string, cfg: FilterConfig): ScreeningRuleId | null {
  if (cfg.exclusions.blockedTerms.some((t) => hasPhrase(keyword, t))) return "X1_EXCLUSION";
  if (cfg.exclusions.blockedTopics.some((t) => hasPhrase(keyword, t))) return "X1_EXCLUSION";
  if (cfg.servicesMap.denyTerms.some((t) => hasPhrase(keyword, t))) return "X2_DENY_TERM";
  if (cfg.site.language.toLowerCase().startsWith("en")) {
    const letters = [...keyword].filter((c) => /\p{L}/u.test(c));
    const latin = letters.filter((c) => /\p{Script=Latin}/u.test(c));
    if (letters.length > 0 && latin.length / letters.length < 0.8) return "X3_LANGUAGE";
  }
  return null;
}

/** Does the keyword mention any service allow term? Computed by code, never by the model. */
export function matchAllowTerms(
  keyword: string,
  services: Engine1Config["servicesMap"]["services"],
): { matched: boolean; serviceIds: string[] } {
  const ids = services.filter((s) => s.allowTerms.some((t) => hasPhrase(keyword, t))).map((s) => s.id);
  return { matched: ids.length > 0, serviceIds: ids };
}
