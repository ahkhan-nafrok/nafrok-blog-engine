import { BrightDataAdapter } from "./brightdata";
import type { SearchAdapter } from "./types";

export * from "./types";
export { BrightDataAdapter } from "./brightdata";
export * from "./gateway";
export * from "./redirect";
/** The only place that maps SERP_PROVIDER to an adapter. */
export function createSearchAdapter(env: {
  SERP_PROVIDER: string;
  SERP_API_KEY?: string | undefined;
  SERP_ZONE: string;
}): SearchAdapter {
  if (env.SERP_PROVIDER === "brightdata") {
    if (!env.SERP_API_KEY) throw new Error("SERP_API_KEY is required when SERP_PROVIDER=brightdata");
    return new BrightDataAdapter({ apiKey: env.SERP_API_KEY, zone: env.SERP_ZONE });
  }
  throw new Error(`Unsupported SERP_PROVIDER "${env.SERP_PROVIDER}". Supported: brightdata`);
}