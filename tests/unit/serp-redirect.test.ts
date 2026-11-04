import { describe, expect, it } from "vitest";
import {
  isGoogleRedirect,
  resolveGoogleRedirect,
  resolveRedirects,
  type RedirectOptions,
} from "@/tools/serp/redirect";

const GOTO = "https://www.google.com/goto?url=CAESdAHrOzAVtoken";
const base = { userAgent: "NafrokBlogEngineBot/1.0 (+https://nafrok.com)", timeoutMs: 1000 };

function fakeFetch(steps: Array<Response | Error>) {
  const calls: string[] = [];
  let i = 0;
  const fetchImpl = (async (url: string) => {
    calls.push(url);
    const next = steps[Math.min(i++, steps.length - 1)];
    if (!next) throw new Error("no step");
    if (next instanceof Error) throw next;
    return next.clone();
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}
const redirect = (location: string, status = 302) =>
  new Response(null, { status, headers: { location } });

describe("isGoogleRedirect", () => {
  it("recognises /goto and /url on google hosts only", () => {
    expect(isGoogleRedirect(GOTO)).toBe(true);
    expect(isGoogleRedirect("https://www.google.com/url?q=x")).toBe(true);
    expect(isGoogleRedirect("https://www.google.co.in/goto?url=x")).toBe(true);
    expect(isGoogleRedirect("https://example.com/goto?url=x")).toBe(false);
    expect(isGoogleRedirect("https://www.google.com/search?q=x")).toBe(false);
    expect(isGoogleRedirect("not a url")).toBe(false);
  });
});

describe("resolveGoogleRedirect", () => {
  it("passes a direct link through without any request", async () => {
    const f = fakeFetch([]);
    const r = await resolveGoogleRedirect("https://zapier.com/blog/x/", { ...base, fetchImpl: f.fetchImpl });
    expect(r).toEqual({ ok: true, url: "https://zapier.com/blog/x/", hops: 0 });
    expect(f.calls).toHaveLength(0);
  });

  it("reads the Location of a 302 and does not visit the real page", async () => {
    const f = fakeFetch([redirect("https://www.geniuserp.com/resources/blog/erp-system-cost/")]);
    const r = await resolveGoogleRedirect(GOTO, { ...base, fetchImpl: f.fetchImpl });
    expect(r).toEqual({ ok: true, url: "https://www.geniuserp.com/resources/blog/erp-system-cost/", hops: 1 });
    expect(f.calls).toEqual([GOTO]);
  });

  it("follows a chain of Google redirects and stops at the first non-Google URL", async () => {
    const f = fakeFetch([
      redirect("https://www.google.com/url?q=abc"),
      redirect("/goto?url=second"),
      redirect("https://primoerp.com/resources/erp-cost-india"),
    ]);
    const r = await resolveGoogleRedirect(GOTO, { ...base, fetchImpl: f.fetchImpl });
    expect(r).toEqual({ ok: true, url: "https://primoerp.com/resources/erp-cost-india", hops: 3 });
  });

  it("gives up after maxHops", async () => {
    const f = fakeFetch([redirect("https://www.google.com/goto?url=again")]);
    const r = await resolveGoogleRedirect(GOTO, { ...base, maxHops: 2, fetchImpl: f.fetchImpl });
    expect(r).toMatchObject({ ok: false, reason: "too_many_hops" });
    expect(f.calls).toHaveLength(2);
  });

  it("reports a consent or block page (200, 429) as bad_status", async () => {
    for (const status of [200, 429]) {
      const f = fakeFetch([new Response("<html>consent</html>", { status })]);
      expect(await resolveGoogleRedirect(GOTO, { ...base, fetchImpl: f.fetchImpl })).toMatchObject({
        ok: false,
        reason: "bad_status",
        detail: `HTTP ${status}`,
      });
    }
  });

  it("reports a redirect without Location, a bad scheme and a network error", async () => {
    expect(
      await resolveGoogleRedirect(GOTO, { ...base, fetchImpl: fakeFetch([new Response(null, { status: 302 })]).fetchImpl }),
    ).toMatchObject({ ok: false, reason: "no_location" });
    expect(
      await resolveGoogleRedirect(GOTO, { ...base, fetchImpl: fakeFetch([redirect("javascript:alert(1)")]).fetchImpl }),
    ).toMatchObject({ ok: false, reason: "bad_location" });
    expect(
      await resolveGoogleRedirect(GOTO, { ...base, fetchImpl: fakeFetch([new TypeError("fetch failed")]).fetchImpl }),
    ).toMatchObject({ ok: false, reason: "network" });
  });

  it("sends the configured User-Agent and never follows redirects itself", async () => {
    let seen: RequestInit | undefined;
    const fetchImpl = (async (_u: string, init: RequestInit) => {
      seen = init;
      return redirect("https://a.com/x");
    }) as unknown as typeof fetch;
    await resolveGoogleRedirect(GOTO, { ...base, fetchImpl });
    expect(seen?.redirect).toBe("manual");
    expect((seen?.headers as Record<string, string>)["User-Agent"]).toBe(base.userAgent);
  });
});

describe("resolveRedirects", () => {
  it("waits only between requests to Google, never for direct links", async () => {
    const sleeps: number[] = [];
    const opts: RedirectOptions = {
      ...base,
      gapMs: 1000,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      fetchImpl: fakeFetch([redirect("https://a.com/1"), redirect("https://b.com/2")]).fetchImpl,
    };
    const out = await resolveRedirects(
      ["https://direct.com/x", GOTO, "https://direct2.com/y", GOTO + "2"],
      opts,
    );
    expect(out.map((r) => r.ok && r.url)).toEqual([
      "https://direct.com/x",
      "https://a.com/1",
      "https://direct2.com/y",
      "https://b.com/2",
    ]);
    expect(sleeps).toEqual([1000]);
  });
});