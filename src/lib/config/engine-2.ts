import { SiteConfig } from "@/schemas/config";
import { WriterLimits, WriterPack, WriterRules } from "@/schemas/writer/config";
import { checkPackSize, PackTooLargeError } from "@/engines/writer/pack/pack";
import type { z } from "zod";

// Static JSON imports: bundled by Next/Vercel, no runtime file reads, same code path in tests and scripts.
import site from "../../../config/shared/site.json";
import limits from "../../../config/engine-2/limits.json";
import rules from "../../../config/engine-2/rules.json";
import pack from "../../../config/engine-2/pack.json";

export type WriterConfig = {
  site: z.infer<typeof SiteConfig>;
  limits: WriterLimits;
  rules: WriterRules;
  pack: WriterPack;
  /** Estimated tokens of the pack text, for the config check and the prompt size budget. */
  packTokens: number;
};

/** Engine 2's own error: it never borrows Engine 1's ConfigError, so the two configs stay independent. */
export class WriterConfigError extends Error {
  constructor(
    public readonly file: string,
    public readonly problems: string[],
  ) {
    super(`Engine 2 config "${file}" is invalid: ${problems.join("; ")}`);
    this.name = "WriterConfigError";
  }
}

function parse<S extends z.ZodType>(file: string, schema: S, raw: unknown): z.infer<S> {
  const r = schema.safeParse(raw);
  if (!r.success) throw new WriterConfigError(file, r.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`));
  return r.data;
}

/** Validate raw config objects. Used by loadWriterConfig and by tests that feed deliberately broken config. */
export function buildWriterConfig(raw: { site: unknown; limits: unknown; rules: unknown; pack: unknown }): WriterConfig {
  const c = {
    site: parse("config/shared/site.json", SiteConfig, raw.site),
    limits: parse("config/engine-2/limits.json", WriterLimits, raw.limits),
    rules: parse("config/engine-2/rules.json", WriterRules, raw.rules),
    pack: parse("config/engine-2/pack.json", WriterPack, raw.pack),
  };
  let packTokens: number;
  try {
    packTokens = checkPackSize(c.pack, c.limits.pack.maxTokens);
  } catch (err) {
    if (err instanceof PackTooLargeError) throw new WriterConfigError("config/engine-2/pack.json", [err.message]);
    throw err;
  }
  if (c.rules.outline.sectionWordsMax < c.limits.draft.unitTargetWords / 3) {
    throw new WriterConfigError("config/engine-2/rules.json", ["outline.sectionWordsMax is too small for draft.unitTargetWords"]);
  }
  return { ...c, packTokens };
}

export function loadWriterConfig(): WriterConfig {
  return buildWriterConfig({ site, limits, rules, pack });
}

/** Versions stored on every article revision (as ruleVersions): { writerLimits: 1, writerRules: 1, writerPack: 1 }. */
export function writerConfigVersions(c: WriterConfig): Record<string, number> {
  return { writerLimits: c.limits.version, writerRules: c.rules.version, writerPack: c.pack.version };
}
