import type { z } from "zod";
import { SiteConfig } from "@/schemas/config";
import { SeoLimits, SeoLinks, SeoPublish, SeoRules, SeoTaxonomy, seoStepWorstCaseSeconds } from "@/schemas/seo/config";

// Static JSON imports: bundled by Next/Vercel, no runtime file reads, same code path in tests and scripts.
import site from "../../../config/shared/site.json";
import limits from "../../../config/engine-3/limits.json";
import rules from "../../../config/engine-3/rules.json";
import publish from "../../../config/engine-3/publish.json";
import taxonomy from "../../../config/engine-3/taxonomy.json";
import links from "../../../config/engine-3/links.json";

export type SeoConfig = {
  site: z.infer<typeof SiteConfig>;
  limits: SeoLimits;
  rules: SeoRules;
  publish: SeoPublish;
  taxonomy: SeoTaxonomy;
  links: SeoLinks;
};

/** Engine 3's own error: it never borrows another engine's. */
export class SeoConfigError extends Error {
  constructor(
    public readonly file: string,
    public readonly problems: string[],
  ) {
    super(`Engine 3 config "${file}" is invalid: ${problems.join("; ")}`);
    this.name = "SeoConfigError";
  }
}

function parse<S extends z.ZodType>(file: string, schema: S, raw: unknown): z.infer<S> {
  const r = schema.safeParse(raw);
  if (!r.success) throw new SeoConfigError(file, r.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`));
  return r.data;
}

/** Validate raw config objects. Used by loadSeoConfig and by tests that feed deliberately broken config. */
export function buildSeoConfig(raw: Record<keyof SeoConfig, unknown>): SeoConfig {
  const c: SeoConfig = {
    site: parse("config/shared/site.json", SiteConfig, raw.site),
    limits: parse("config/engine-3/limits.json", SeoLimits, raw.limits),
    rules: parse("config/engine-3/rules.json", SeoRules, raw.rules),
    publish: parse("config/engine-3/publish.json", SeoPublish, raw.publish),
    taxonomy: parse("config/engine-3/taxonomy.json", SeoTaxonomy, raw.taxonomy),
    links: parse("config/engine-3/links.json", SeoLinks, raw.links),
  };
  const l = c.limits;
  const worst = seoStepWorstCaseSeconds(l);
  if (worst > l.step.maxSeconds * 0.9) {
    throw new SeoConfigError("config/engine-3/limits.json", [`one model step can take ${Math.ceil(worst)} s, over 90% of ${l.step.maxSeconds} s`]);
  }
  if (l.attempts.primary + l.attempts.escalation > l.runBudget.maxModelCalls) {
    throw new SeoConfigError("config/engine-3/limits.json", ["attempts exceed runBudget.maxModelCalls"]);
  }
  return c;
}

export function loadSeoConfig(): SeoConfig {
  return buildSeoConfig({ site, limits, rules, publish, taxonomy, links });
}

export function seoConfigVersions(c: SeoConfig): Record<string, number> {
  return { seoLimits: c.limits.version, seoRules: c.rules.version, seoPublish: c.publish.version, seoTaxonomy: c.taxonomy.version, seoLinks: c.links.version };
}
