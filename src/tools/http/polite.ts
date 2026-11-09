/**
 * Polite HTTP for every page, sitemap and feed we read (file 03, B6 and B14).
 * robots.txt respected, about 1 request per second per domain, hard timeout, hard size cap,
 * manual redirects (each hop re-checked), http(s) only, no private or local addresses.
 * Everything it returns is UNTRUSTED text.
 */
export type HttpLimits = {
  userAgent: string;
  timeoutMs: number;
  maxPageBytes: number;
  maxRequestsPerSecondPerDomain: number;
};

export type HttpErrorKind =
  | "bad_url"
  | "blocked_host"
  | "robots_disallowed"
  | "timeout"
  | "too_large"
  | "bad_status"
  | "too_many_redirects"
  | "network";

export class HttpError extends Error {
  constructor(
    public readonly kind: HttpErrorKind,
    message: string,
    public readonly status: number | null = null,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export type HttpDeps = {
  fetch?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
};

export type HttpText = { status: number; text: string; finalUrl: string; contentType: string };

const MAX_REDIRECTS = 3;
const PRIVATE_V4 = /^(10\.|127\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;

/** Rejects non-http(s), credentials in the URL, localhost and private or link-local IP literals. DNS-level checks are not done here. */
export function assertPublicHttpUrl(raw: string): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new HttpError("bad_url", "not a valid URL");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new HttpError("bad_url", `protocol ${u.protocol} is not allowed`);
  if (u.username || u.password) throw new HttpError("bad_url", "credentials in URL are not allowed");
  const host = u.hostname.toLowerCase();
  const bare = host.replace(/^\[|\]$/g, "");
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    PRIVATE_V4.test(bare) ||
    bare === "::1" ||
    /^(fc|fd|fe80)/i.test(bare)
  ) {
    throw new HttpError("blocked_host", `host ${host} is not allowed`);
  }
  return u;
}

type RobotsRules = { allow: string[]; disallow: string[] };

/** Minimal robots.txt: the group for our user-agent token, else "*". Longest matching rule wins, Allow wins ties. */
export function parseRobots(text: string, userAgent: string): RobotsRules {
  const token = (userAgent.split(/[\s/]/)[0] ?? "").toLowerCase();
  const groups: Array<{ agents: string[]; allow: string[]; disallow: string[] }> = [];
  let current: { agents: string[]; allow: string[]; disallow: string[] } | null = null;
  let lastWasAgent = false;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;
    const at = line.indexOf(":");
    if (at < 0) continue;
    const key = line.slice(0, at).trim().toLowerCase();
    const value = line.slice(at + 1).trim();
    if (key === "user-agent") {
      if (!current || !lastWasAgent) {
        current = { agents: [], allow: [], disallow: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!current) continue;
    if (key === "allow" && value) current.allow.push(value);
    if (key === "disallow" && value) current.disallow.push(value);
  }
  const specific = groups.filter((g) => g.agents.includes(token));
  const chosen = specific.length ? specific : groups.filter((g) => g.agents.includes("*"));
  return {
    allow: chosen.flatMap((g) => g.allow),
    disallow: chosen.flatMap((g) => g.disallow),
  };
}

function ruleMatches(rule: string, path: string): boolean {
  const anchored = rule.endsWith("$");
  const body = anchored ? rule.slice(0, -1) : rule;
  const re = new RegExp("^" + body.split("*").map((p) => p.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*") + (anchored ? "$" : ""));
  return re.test(path);
}

export function robotsAllows(rules: RobotsRules, pathAndQuery: string): boolean {
  let best: { len: number; allow: boolean } | null = null;
  for (const r of rules.disallow) if (ruleMatches(r, pathAndQuery) && (!best || r.length > best.len)) best = { len: r.length, allow: false };
  for (const r of rules.allow) if (ruleMatches(r, pathAndQuery) && (!best || r.length >= best.len)) best = { len: r.length, allow: true };
  return best ? best.allow : true;
}

export class PoliteHttp {
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly lastHit = new Map<string, number>();
  private readonly robots = new Map<string, Promise<RobotsRules | "deny">>();

  constructor(
    private readonly limits: HttpLimits,
    deps: HttpDeps = {},
  ) {
    this.fetchImpl = deps.fetch ?? fetch;
    this.now = deps.now ?? (() => Date.now());
    this.sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  /** GET text with all the safeguards. Throws HttpError. A non-2xx status throws bad_status. */
  async getText(url: string, opts: { accept?: string; checkRobots?: boolean } = {}): Promise<HttpText> {
    let current = assertPublicHttpUrl(url);
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (opts.checkRobots !== false) await this.assertRobots(current);
      const res = await this.request(current, opts.accept ?? "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.5");
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        await res.body?.cancel();
        if (!location) throw new HttpError("bad_status", `redirect without location`, res.status);
        if (hop === MAX_REDIRECTS) throw new HttpError("too_many_redirects", `more than ${MAX_REDIRECTS} redirects`);
        current = assertPublicHttpUrl(new URL(location, current).toString());
        continue;
      }
      if (res.status < 200 || res.status >= 300) {
        await res.body?.cancel();
        throw new HttpError("bad_status", `HTTP ${res.status}`, res.status);
      }
      const text = await this.readCapped(res);
      return { status: res.status, text, finalUrl: current.toString(), contentType: res.headers.get("content-type") ?? "" };
    }
    throw new HttpError("too_many_redirects", "redirect loop");
  }

  private async assertRobots(url: URL): Promise<void> {
    let pending = this.robots.get(url.origin);
    if (!pending) {
      pending = this.loadRobots(url.origin);
      this.robots.set(url.origin, pending);
    }
    const rules = await pending;
    if (rules === "deny") throw new HttpError("robots_disallowed", `robots.txt unavailable for ${url.host}; not fetching`);
    if (!robotsAllows(rules, url.pathname + url.search)) {
      throw new HttpError("robots_disallowed", `robots.txt disallows ${url.pathname}`);
    }
  }

  /**
   * robots.txt is fetched with the same redirect rules as pages: up to MAX_REDIRECTS hops, each re-checked
   * (http(s) only, no private addresses). A bare domain that redirects to www, or http to https, is normal.
   * Anything unclear (loop, missing Location, 5xx, 401/403, network error) still means "do not fetch".
   */
  private async loadRobots(origin: string): Promise<RobotsRules | "deny"> {
    try {
      let target = new URL("/robots.txt", origin);
      for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        const res = await this.request(target, "text/plain");
        if (res.status >= 300 && res.status < 400) {
          const location = res.headers.get("location");
          await res.body?.cancel();
          if (!location || hop === MAX_REDIRECTS) return "deny";
          target = assertPublicHttpUrl(new URL(location, target).toString());
          continue;
        }
        if (res.status === 404 || res.status === 410) {
          await res.body?.cancel();
          return { allow: [], disallow: [] };
        }
        if (res.status >= 200 && res.status < 300) return parseRobots(await this.readCapped(res), this.limits.userAgent);
        await res.body?.cancel();
        return "deny"; // 5xx or 401/403: assume not allowed rather than guess
      }
      return "deny";
    } catch {
      return "deny";
    }
  }

  private async request(url: URL, accept: string): Promise<Response> {
    const gap = Math.ceil(1000 / this.limits.maxRequestsPerSecondPerDomain);
    const last = this.lastHit.get(url.host);
    if (last !== undefined) {
      const wait = last + gap - this.now();
      if (wait > 0) await this.sleep(wait);
    }
    this.lastHit.set(url.host, this.now());
    try {
      return await this.fetchImpl(url, {
        redirect: "manual",
        headers: { "User-Agent": this.limits.userAgent, Accept: accept },
        signal: AbortSignal.timeout(this.limits.timeoutMs),
      });
    } catch (err) {
      const name = (err as { name?: string } | null)?.name ?? "";
      if (name === "TimeoutError" || name === "AbortError") throw new HttpError("timeout", `timed out after ${this.limits.timeoutMs} ms`);
      throw new HttpError("network", "network error");
    }
  }

  private async readCapped(res: Response): Promise<string> {
    const declared = Number(res.headers.get("content-length") ?? "0");
    if (declared > this.limits.maxPageBytes) {
      await res.body?.cancel();
      throw new HttpError("too_large", `declared size ${declared} exceeds ${this.limits.maxPageBytes}`);
    }
    if (!res.body) return "";
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > this.limits.maxPageBytes) {
        await reader.cancel();
        throw new HttpError("too_large", `body exceeds ${this.limits.maxPageBytes} bytes`);
      }
      chunks.push(value);
    }
    return new TextDecoder("utf-8", { fatal: false }).decode(Buffer.concat(chunks));
  }
}