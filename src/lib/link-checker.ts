import type { LinkChecker, LinkResult } from "@/engines/publish/ports";

/**
 * Checks that pages on the site's OWN host answer normally. Other hosts are never fetched, so this cannot be pointed
 * at internal addresses. Redirects are followed by hand, only to the same host over https, up to a limit.
 */
export class HttpLinkChecker implements LinkChecker {
  constructor(
    private readonly siteHost: string,
    private readonly opts: { timeoutMs: number; maxRedirects: number },
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async check(urls: string[]): Promise<LinkResult[]> {
    return Promise.all(urls.map((u) => this.one(u)));
  }

  private async one(url: string): Promise<LinkResult> {
    let current = url;
    try {
      for (let hop = 0; hop <= this.opts.maxRedirects; hop++) {
        const u = new URL(current);
        if (u.protocol !== "https:" || u.host !== this.siteHost) return { url, ok: false, reason: "not on this site over https" };
        let res = await this.fetchImpl(current, { method: "HEAD", redirect: "manual", signal: AbortSignal.timeout(this.opts.timeoutMs) });
        if ([403, 405, 501].includes(res.status)) res = await this.fetchImpl(current, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(this.opts.timeoutMs) });
        if (res.status >= 300 && res.status < 400) {
          const loc = res.headers.get("location");
          if (!loc) return { url, ok: false, reason: `HTTP ${res.status} without a location` };
          current = new URL(loc, current).toString();
          continue;
        }
        return res.status >= 200 && res.status < 300 ? { url, ok: true } : { url, ok: false, reason: `HTTP ${res.status}` };
      }
      return { url, ok: false, reason: "too many redirects" };
    } catch (e) {
      const name = (e as { name?: string }).name;
      return { url, ok: false, reason: name === "TimeoutError" || name === "AbortError" ? "timed out" : "could not be reached" };
    }
  }
}
