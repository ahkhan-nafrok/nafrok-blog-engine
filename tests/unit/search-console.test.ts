import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchReport, integrationEnabled, reportWindow } from "@/engines/research/search-console";

import { googleConfig } from "@/lib/gsc-oauth";
const window = reportWindow(new Date("2027-01-03T02:53:00Z"));

const metrics = { clicks: 1, impressions: 10, ctr: 0.1, position: 4.2 };
function mockGoogle(...results: unknown[]) {
  const responses = [...results];
  const mock = vi.fn<(url: string, options: RequestInit) => Promise<Response>>(async () => {
    const next = responses.shift();
    if (next === undefined) throw new Error("unexpected request");
    return next instanceof Response ? next : Response.json(next);
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("weekly Search Console", () => {
  it("keeps the last Sunday window through Saturday and crosses a year boundary", () => {
    expect(window).toEqual({ startDate: "2026-12-24", endDate: "2026-12-30" });
    expect(reportWindow(new Date("2027-01-09T18:29:59Z"))).toEqual(window);
    expect(reportWindow(new Date("2027-01-10T02:53:00Z")).startDate).toBe("2026-12-31");
    expect(reportWindow(new Date("2027-03-21T02:53:00Z"))).toEqual({
      startDate: "2027-03-11",
      endDate: "2027-03-17",
    });
  });

  it("requires explicit production opt-in and restricts identity configuration", () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("GSC_ENABLED", "true");
    expect(integrationEnabled()).toBe(false);
    vi.stubEnv("VERCEL_ENV", "production");
    expect(integrationEnabled()).toBe(true);
    vi.stubEnv("GSC_ENABLED", "false");
    expect(integrationEnabled()).toBe(false);
    vi.stubEnv("GSC_CLIENT_ID", "123.apps.googleusercontent.com");
    vi.stubEnv("GSC_CLIENT_SECRET", "test-secret-123456789");
    vi.stubEnv("GSC_REDIRECT_URI", "https://engine.example/api/gsc/callback");
    expect(googleConfig()).toBeTruthy();
    vi.stubEnv("GSC_REDIRECT_URI", "http://engine.example/api/gsc/callback");
    expect(googleConfig()).toBeNull();
  });

  it("keeps independent totals and fetches only bounded finalized data", async () => {
    const mock = mockGoogle(
      { rows: [{ ...metrics, clicks: 4, ctr: 0.4 }] },
      { rows: [{ ...metrics, keys: ["https://nafrok.com/"] }] },
      { rows: [{ ...metrics, keys: ["crm india"] }] },
      { rows: [{ ...metrics, keys: ["https://nafrok.com/", "crm india"] }] },
    );
    const report = await fetchReport("reader", window);
    expect(report.totals?.clicks).toBe(4);
    expect(report.pageQueries[0]?.keys?.[1]).toBe("crm india");
    const bodies = mock.mock.calls.map(([, options]) => JSON.parse(String(options.body)));
    expect(bodies.map((b) => b.dimensions)).toEqual([[], ["page"], ["query"], ["page", "query"]]);
    for (const [url, options] of mock.mock.calls) {
      expect(url).toContain("/sc-domain%3Anafrok.com/searchAnalytics/query");
      expect(options.headers).toMatchObject({ Authorization: "Bearer reader" });
      expect(JSON.parse(String(options.body))).toMatchObject({
        ...window,
        type: "web",
        dataState: "final",
      });
    }
  });

  it("handles a new site without treating missing metrics as zeros", async () => {
    const mock = mockGoogle({ responseAggregationType: "byProperty" });
    expect((await fetchReport("reader", window)).totals).toBeNull();
    expect(mock).toHaveBeenCalledTimes(1);
  });

  it("rejects malformed reports and keeps provider details out of errors", async () => {
    mockGoogle({ rows: [metrics] }, { rows: [metrics] });
    await expect(fetchReport("reader", window)).rejects.toThrow(
      "Unexpected Search Console dimensions",
    );
    mockGoogle(new Response("private response", { status: 403 }));
    await expect(fetchReport("reader", window)).rejects.toThrow(/^Search Console HTTP 403$/);
  });
});
