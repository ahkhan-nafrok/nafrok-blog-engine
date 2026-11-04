import {
  SerpProviderError,
  SerpResponse,
  type ProviderErrorDetail,
  type SearchAdapter,
} from "./types";

/**
 * Bright Data SERP API adapter (zone type: SERP API, Full JSON parsed).
 *
 * Request:  POST https://api.brightdata.com/request  { zone, url: <google search url + brd_json=1>, format: "json" }
 * Response: { status_code, headers, body }  where `body` is a JSON string (or object) with `organic`, `related`, ...
 * A failure can arrive as outer HTTP 200 with an INNER status_code of 502. Both levels are checked.
 *
 * Result links may be Google redirect links (/goto or /url). We unwrap them when the real URL is embedded;
 * otherwise the real domain comes from `display_link` or `source`. Field names below are the documented
 * Bright Data names; the fixture test (tests/unit/serp-brightdata.test.ts) proves them against YOUR saved responses.
 */

const GOOGLE = "https://www.google.com";
const DEFAULT_ENDPOINT = "https://api.brightdata.com/request";
const DEFAULT_TIMEOUT_MS = 60_000;

/** Top-level keys that are not "SERP features". Everything else with content is reported as a feature. */
const NON_FEATURE_KEYS = new Set([
  "general",
  "input",
  "navigation",
  "pagination",
  "organic",
  "related",
  "images",
]);

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const isGoogleHost = (host: string): boolean => /(^|\.)google\.[a-z.]+$/i.test(host);

export type ParseContext = { query: string; country: string; language: string; now?: Date };

/** Turn a result link into the real page URL when possible. Returns "" when the link is unusable. */
export function resolveLink(raw: string): string {
  if (!raw) return "";
  let u: URL;
  try {
    u = new URL(raw, GOOGLE);
  } catch {
    return "";
  }
  if (isGoogleHost(u.hostname) && (u.pathname === "/goto" || u.pathname === "/url")) {
    for (const key of ["url", "q", "u"]) {
      const target = u.searchParams.get(key);
      if (target && /^https?:\/\//i.test(target)) return target;
    }
  }
  return u.toString();
}

function hostFrom(text: string): string {
  const first =
    text
      .trim()
      .toLowerCase()
      .replace(/^[a-z]+:\/\//, "")
      .split(/[\s›/?#]/)[0] ?? "";
  const host = first.replace(/^www\./, "").replace(/:\d+$/, "");
  return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(host) ? host : "";
}

function domainOf(item: Json, url: string): string {
  const fromDisplay = hostFrom(str(item.display_link));
  if (fromDisplay) return fromDisplay;
  const fromSource = hostFrom(str(item.source));
  if (fromSource) return fromSource;
  try {
    const host = new URL(url).hostname.replace(/^www\./, "");
    if (!isGoogleHost(host)) return host;
  } catch {
    /* fall through */
  }
  return "unknown";
}

function headerGet(headers: unknown, name: string): string | null {
  if (!isObj(headers)) return null;
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === name && typeof v === "string" && v) return v;
  }
  return null;
}

export function classifyStatus(status: number): "transient" | "blocked" | "failed" {
  if (status === 429 || status >= 500) return "transient";
  if (status === 401 || status === 403 || status === 407) return "blocked";
  return "failed";
}

/** Accepts the outer envelope ({status_code, headers, body}) or a bare body. Throws SerpProviderError on failure. */
export function parseBrightDataRaw(raw: unknown, ctx: ParseContext): SerpResponse {
  let body: unknown = raw;
  let innerStatus: number | null = null;
  let errorHeader: string | null = null;
  let errorCode: string | null = null;

  if (isObj(raw) && "status_code" in raw && "body" in raw) {
    const code = Number(raw.status_code);
    if (!Number.isFinite(code)) {
      throw new SerpProviderError("failed", "inner status_code is not a number");
    }
    innerStatus = code;
    errorHeader = headerGet(raw.headers, "x-brd-error");
    errorCode = headerGet(raw.headers, "x-brd-error-code");
    body = raw.body;
    if (code >= 400) {
      throw new SerpProviderError(classifyStatus(code), `inner status ${code}`, {
        innerStatus,
        errorHeader,
        errorCode,
      });
    }
  }

  if (typeof body === "string") {
    try {
      body = JSON.parse(body) as unknown;
    } catch {
      throw new SerpProviderError("failed", "body is not valid JSON", { innerStatus, errorHeader, errorCode });
    }
  }
  if (!isObj(body)) {
    throw new SerpProviderError("failed", "body is not a JSON object", { innerStatus, errorHeader, errorCode });
  }

  try {
    return buildResponse(body, ctx);
  } catch (err) {
    if (err instanceof SerpProviderError) throw err;
    throw new SerpProviderError("failed", "response did not match the expected shape", {
      innerStatus,
      errorHeader,
      errorCode,
    });
  }
}

function buildResponse(body: Json, ctx: ParseContext): SerpResponse {
  const organic: Array<{ position: number; title: string; url: string; domain: string; snippet: string }> = [];
  const rawOrganic = Array.isArray(body.organic) ? body.organic : [];
  rawOrganic.forEach((item: unknown, i: number) => {
    if (!isObj(item)) return;
    const url = resolveLink(str(item.link) || str(item.url));
    if (!url) return;
    const rank = typeof item.rank === "number" && item.rank > 0 ? Math.trunc(item.rank) : i + 1;
    organic.push({
      position: rank,
      title: str(item.title),
      url,
      domain: domainOf(item, url),
      snippet: str(item.description) || str(item.snippet),
    });
  });

  const uniq = (xs: string[]) => [...new Set(xs.filter(Boolean))];
  const related = uniq(
    (Array.isArray(body.related) ? body.related : []).map((r: unknown) =>
      typeof r === "string" ? r.trim() : isObj(r) ? str(r.text) || str(r.query) || str(r.title) : "",
    ),
  );
  const paa = uniq(
    (Array.isArray(body.people_also_ask) ? body.people_also_ask : []).map((q: unknown) =>
      typeof q === "string" ? q.trim() : isObj(q) ? str(q.question) || str(q.title) : "",
    ),
  );
  const features = Object.entries(body)
    .filter(([key, value]) => {
      if (NON_FEATURE_KEYS.has(key)) return false;
      if (Array.isArray(value)) return value.length > 0;
      if (isObj(value)) return Object.keys(value).length > 0;
      return value !== null && value !== undefined && value !== "";
    })
    .map(([key]) => key);

  return SerpResponse.parse({
    query: ctx.query,
    country: ctx.country,
    language: ctx.language,
    organicResults: organic,
    relatedSearches: related,
    peopleAlsoAsk: paa,
    features,
    retrievedAt: ctx.now ?? new Date(),
  });
}

export type LinkKind = "direct" | "unwrapped" | "google-redirect" | "unusable";

/** For the redirect probe script: how each organic link in a saved response looks. */
export function describeLinks(raw: unknown): Array<{
  rawLink: string;
  resolved: string;
  kind: LinkKind;
  domain: string;
}> {
  let body: unknown = isObj(raw) && "body" in raw ? raw.body : raw;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body) as unknown;
    } catch {
      return [];
    }
  }
  if (!isObj(body) || !Array.isArray(body.organic)) return [];
  return body.organic.filter(isObj).map((item) => {
    const rawLink = str(item.link) || str(item.url);
    const resolved = resolveLink(rawLink);
    let kind: LinkKind = "unusable";
    if (resolved) {
      const host = new URL(resolved).hostname;
      const rawIsGoogleRedirect = !/^https?:\/\//i.test(rawLink) || isGoogleHost(new URL(rawLink, GOOGLE).hostname);
      if (isGoogleHost(host)) kind = "google-redirect";
      else kind = rawIsGoogleRedirect ? "unwrapped" : "direct";
    }
    return { rawLink, resolved, kind, domain: resolved ? domainOf(item, resolved) : "unknown" };
  });
}

export type BrightDataOptions = {
  apiKey: string;
  zone: string;
  endpoint?: string;
  timeoutMs?: number;
  /** Inject a fake in tests. When absent, the real network is used (blocked under Vitest unless ALLOW_LIVE_SERP=1). */
  fetchImpl?: typeof fetch;
};

export class BrightDataAdapter implements SearchAdapter {
  constructor(private readonly opts: BrightDataOptions) {}

  async search(input: { query: string; country: string; language: string }): Promise<SerpResponse> {
    if (!this.opts.fetchImpl && process.env.VITEST && process.env.ALLOW_LIVE_SERP !== "1") {
      throw new SerpProviderError(
        "failed",
        "Live SERP call blocked under Vitest. Use a fixture, or set ALLOW_LIVE_SERP=1 on purpose.",
      );
    }
    const doFetch = this.opts.fetchImpl ?? fetch;
    const target = new URL(`${GOOGLE}/search`);
    target.searchParams.set("q", input.query);
    target.searchParams.set("gl", input.country.toLowerCase());
    target.searchParams.set("hl", input.language.toLowerCase());
    target.searchParams.set("brd_json", "1");

    let res: Response;
    try {
      res = await doFetch(this.opts.endpoint ?? DEFAULT_ENDPOINT, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.opts.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ zone: this.opts.zone, url: target.toString(), format: "json" }),
        signal: AbortSignal.timeout(this.opts.timeoutMs ?? DEFAULT_TIMEOUT_MS),
      });
    } catch (err) {
      const reason = err instanceof Error ? err.name : "unknown";
      throw new SerpProviderError("transient", `network error (${reason})`);
    }

    const outerHeader = res.headers.get("x-brd-error");
    const outerCode = res.headers.get("x-brd-error-code");
    if (!res.ok) {
      throw new SerpProviderError(classifyStatus(res.status), `Bright Data HTTP ${res.status}`, {
        outerStatus: res.status,
        errorHeader: outerHeader,
        errorCode: outerCode,
      });
    }

    let raw: unknown;
    try {
      raw = await res.json();
    } catch {
      throw new SerpProviderError("failed", "outer response is not JSON", {
        outerStatus: res.status,
        errorHeader: outerHeader,
        errorCode: outerCode,
      });
    }

    try {
      return parseBrightDataRaw(raw, {
        query: input.query,
        country: input.country,
        language: input.language,
      });
    } catch (err) {
      if (err instanceof SerpProviderError) {
        const detail: ProviderErrorDetail = {
          outerStatus: res.status,
          innerStatus: err.innerStatus,
          errorHeader: err.errorHeader ?? outerHeader,
          errorCode: err.errorCode ?? outerCode,
        };
        throw new SerpProviderError(err.outcome, err.message, detail);
      }
      throw err;
    }
  }
}