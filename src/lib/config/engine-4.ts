import type { z } from "zod";
import { SiteConfig } from "@/schemas/config";
import { PubLimits, PubPresentation } from "@/schemas/publish/config";

// Static JSON imports: bundled by Next/Vercel, no runtime file reads, same code path in tests and scripts.
import site from "../../../config/shared/site.json";
import limits from "../../../config/engine-4/limits.json";
import presentation from "../../../config/engine-4/presentation.json";

export type PubConfig = { site: z.infer<typeof SiteConfig>; limits: PubLimits; presentation: PubPresentation };

/** Engine 4's own error: it never borrows another engine's. */
export class PubConfigError extends Error {
  constructor(
    public readonly file: string,
    public readonly problems: string[],
  ) {
    super(`Engine 4 config "${file}" is invalid: ${problems.join("; ")}`);
    this.name = "PubConfigError";
  }
}

function parse<S extends z.ZodType>(file: string, schema: S, raw: unknown): z.infer<S> {
  const r = schema.safeParse(raw);
  if (!r.success) throw new PubConfigError(file, r.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`));
  return r.data;
}

/** Validate raw config objects. Used by loadPubConfig and by tests that feed deliberately broken config. */
export function buildPubConfig(raw: Record<keyof PubConfig, unknown>): PubConfig {
  const c: PubConfig = {
    site: parse("config/shared/site.json", SiteConfig, raw.site),
    limits: parse("config/engine-4/limits.json", PubLimits, raw.limits),
    presentation: parse("config/engine-4/presentation.json", PubPresentation, raw.presentation),
  };
  const p = c.presentation;
  const profiles = (u: string) => /^https:\/\/(www\.)?(linkedin\.com|github\.com)\//.test(u);
  const links = new Set(p.authorLinks.map((l) => l.url));
  const missing = p.author.sameAs.filter(profiles).filter((u) => !links.has(u));
  if (missing.length) throw new PubConfigError("config/engine-4/presentation.json", [`author.sameAs profile(s) missing from authorLinks: ${missing.join(", ")}`]);
  const dupLabel = p.authorLinks.map((l) => l.label).filter((l, i, a) => a.indexOf(l) !== i);
  if (dupLabel.length) throw new PubConfigError("config/engine-4/presentation.json", [`duplicate authorLinks label: ${dupLabel.join(", ")}`]);
  if (c.limits.images.minWidth > c.limits.images.maxSide || c.limits.images.minHeight > c.limits.images.maxSide) {
    throw new PubConfigError("config/engine-4/limits.json", ["images.minWidth/minHeight exceed images.maxSide"]);
  }
  if (c.limits.api.listDefault > c.limits.api.listMax) throw new PubConfigError("config/engine-4/limits.json", ["api.listDefault exceeds api.listMax"]);
  return c;
}

export function loadPubConfig(): PubConfig {
  return buildPubConfig({ site, limits, presentation });
}

export function pubConfigVersions(c: PubConfig): Record<string, number> {
  return { pubLimits: c.limits.version, pubPresentation: c.presentation.version };
}
