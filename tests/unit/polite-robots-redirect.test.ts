import { describe, expect, it } from "vitest";
import { PoliteHttp } from "@/tools/http/polite";

const limits = { userAgent: "NafrokBlogEngineBot/1.0 (+https://nafrok.com)", timeoutMs: 1000, maxPageBytes: 2000, maxRequestsPerSecondPerDomain: 1 };

type Route = { status?: number; body?: string; headers?: Record<string, string> };

function make(routes: Record<string, Route>) {
  const log: string[] = [];
  const fetchImpl = (async (input: URL | string) => {
    const url = String(input);
    log.push(url);
    const r = routes[url];
    if (!r) return new Response("not found", { status: 404 });
    return new Response(r.body ?? "", { status: r.status ?? 200, headers: r.headers ?? {} });
  }) as typeof fetch;
  const clock = { t: 0 };
  const http = new PoliteHttp(limits, {
    fetch: fetchImpl,
    now: () => clock.t,
    sleep: async (ms) => {
      clock.t += ms;
    },
  });
  return { http, log };
}

describe("robots.txt behind a redirect", () => {
  it("follows bare domain to www and applies the rules found there", async () => {
    const { http, log } = make({
      "https://a.com/robots.txt": { status: 301, headers: { location: "https://www.a.com/robots.txt" } },
      "https://www.a.com/robots.txt": { body: "User-agent: *\nDisallow: /private/\n" },
      "https://a.com/ok": { body: "fine" },
      "https://a.com/private/x": { body: "secret" },
    });
    expect((await http.getText("https://a.com/ok")).text).toBe("fine");
    await expect(http.getText("https://a.com/private/x")).rejects.toMatchObject({ kind: "robots_disallowed" });
    expect(log).not.toContain("https://a.com/private/x");
    expect(log.filter((u) => u.endsWith("/robots.txt"))).toHaveLength(2); // robots read once per origin
  });

  it("still refuses when robots.txt redirects to a private address", async () => {
    const { http } = make({
      "https://a.com/robots.txt": { status: 302, headers: { location: "http://169.254.169.254/robots.txt" } },
      "https://a.com/ok": { body: "fine" },
    });
    await expect(http.getText("https://a.com/ok")).rejects.toMatchObject({ kind: "robots_disallowed" });
  });

  it("gives up on a robots.txt redirect loop instead of looping", async () => {
    const { http, log } = make({
      "https://a.com/robots.txt": { status: 301, headers: { location: "/robots.txt" } },
      "https://a.com/ok": { body: "fine" },
    });
    await expect(http.getText("https://a.com/ok")).rejects.toMatchObject({ kind: "robots_disallowed" });
    expect(log.length).toBeLessThanOrEqual(5);
  });

  it("a redirect without Location is not allowed", async () => {
    const { http } = make({ "https://a.com/robots.txt": { status: 301 }, "https://a.com/ok": { body: "fine" } });
    await expect(http.getText("https://a.com/ok")).rejects.toMatchObject({ kind: "robots_disallowed" });
  });
});
