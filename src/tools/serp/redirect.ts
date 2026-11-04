/**
 * Resolves Google result redirects (https://www.google.com/goto?url=<opaque token>) to the real page URL.
 *
 * Verified by the redirect probe on real Bright Data results: Google answers the /goto link with a 302 whose
 * Location is the real article. We read ONLY that Location header (one request to Google, no page download)
 * and return the real URL without visiting it. The page fetcher (M4) visits it later, with robots.txt,
 * per-domain throttle and size limits.
 *
 * Direct links pass through untouched at no cost. Resolve right after the SERP fetch: the tokens are
 * Google's and may expire, so never store an unresolved /goto link for later.
 */

export type RedirectFailure =
  | "no_location"
  | "too_many_hops"
  | "bad_status"
  | "bad_location"
  | "network";

export type RedirectResult =
  | { ok: true; url: string; hops: number }
  | { ok: false; reason: RedirectFailure; detail: string };

export type RedirectOptions = {
  userAgent: string;
  timeoutMs: number;
  /** Maximum chained Google redirects before giving up. Default 3. */
  maxHops?: number;
  /** Pause between requests to Google in resolveRedirects. Default 1000 (1 request per second). */
  gapMs?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
};

const isGoogleHost = (host: string): boolean => /(^|\.)google\.[a-z.]+$/i.test(host);

export function isGoogleRedirect(url: string): boolean {
  try {
    const u = new URL(url);
    return isGoogleHost(u.hostname) && (u.pathname === "/goto" || u.pathname === "/url");
  } catch {
    return false;
  }
}

export async function resolveGoogleRedirect(
  url: string,
  opts: RedirectOptions,
): Promise<RedirectResult> {
  if (!isGoogleRedirect(url)) return { ok: true, url, hops: 0 };
  const doFetch = opts.fetchImpl ?? fetch;
  const maxHops = opts.maxHops ?? 3;
  let current = url;

  for (let hop = 1; hop <= maxHops; hop++) {
    let res: Response;
    try {
      res = await doFetch(current, {
        redirect: "manual",
        headers: { "User-Agent": opts.userAgent },
        signal: AbortSignal.timeout(opts.timeoutMs),
      });
    } catch (err) {
      return { ok: false, reason: "network", detail: err instanceof Error ? err.name : "unknown" };
    }
    // Not awaited: we only need the status and headers, and cancelling must never block the run.
    void res.body?.cancel().catch(() => undefined);

    if (res.status < 300 || res.status >= 400) {
      return { ok: false, reason: "bad_status", detail: `HTTP ${res.status}` };
    }
    const location = res.headers.get("location");
    if (!location) return { ok: false, reason: "no_location", detail: `HTTP ${res.status}` };

    let next: URL;
    try {
      next = new URL(location, current);
    } catch {
      return { ok: false, reason: "bad_location", detail: "unparseable Location" };
    }
    if (next.protocol !== "http:" && next.protocol !== "https:") {
      return { ok: false, reason: "bad_location", detail: `scheme ${next.protocol}` };
    }
    if (!isGoogleHost(next.hostname)) return { ok: true, url: next.toString(), hops: hop };
    current = next.toString();
  }
  return { ok: false, reason: "too_many_hops", detail: `more than ${maxHops} Google hops` };
}

/** Sequential, polite: waits gapMs between requests to Google. Direct links cost nothing and cause no wait. */
export async function resolveRedirects(
  urls: string[],
  opts: RedirectOptions,
): Promise<RedirectResult[]> {
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const gap = opts.gapMs ?? 1000;
  const out: RedirectResult[] = [];
  let requested = false;
  for (const url of urls) {
    if (isGoogleRedirect(url) && requested) await sleep(gap);
    if (isGoogleRedirect(url)) requested = true;
    out.push(await resolveGoogleRedirect(url, opts));
  }
  return out;
}