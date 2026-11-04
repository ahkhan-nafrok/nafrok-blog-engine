import { Engine1ConfigSchemas, type Engine1Config } from "@/schemas/config";

// Static JSON imports: bundled by Next/Vercel, no runtime file reads, same code path in tests and scripts.
import site from "../../../config/shared/site.json";
import seeds from "../../../config/engine-1/seeds.json";
import exclusions from "../../../config/engine-1/exclusions.json";
import servicesMap from "../../../config/engine-1/services-map.json";
import thresholds from "../../../config/engine-1/thresholds.json";
import limits from "../../../config/engine-1/limits.json";
import feeds from "../../../config/engine-1/feeds.json";
import competitors from "../../../config/engine-1/competitors.json";
import heavyDomains from "../../../config/engine-1/heavy-domains.json";

const raw = {
  site,
  seeds,
  exclusions,
  servicesMap,
  thresholds,
  limits,
  feeds,
  competitors,
  heavyDomains,
};

export class ConfigError extends Error {
  constructor(
    public readonly file: string,
    public readonly problems: string[],
  ) {
    super(`Config "${file}" is invalid: ${problems.join("; ")}`);
    this.name = "ConfigError";
  }
}

/** Validate every Engine 1 config file. Throws ConfigError naming the file and the problems. */
export function loadEngine1Config(): Engine1Config {
  const out: Record<string, unknown> = {};
  for (const [key, schema] of Object.entries(Engine1ConfigSchemas)) {
    const result = schema.safeParse(raw[key as keyof typeof raw]);
    if (!result.success) {
      throw new ConfigError(
        key,
        result.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`),
      );
    }
    out[key] = result.data;
  }
  return out as Engine1Config;
}

/** Versions stored on every research run: { seeds: 1, thresholds: 1, ... } */
export function configVersions(config: Engine1Config): Record<string, number> {
  return Object.fromEntries(
    Object.entries(config).map(([k, v]) => [k, (v as { version: number }).version]),
  );
}
