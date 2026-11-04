import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  BrightDataAdapter,
  classifyStatus,
  describeLinks,
  parseBrightDataRaw,
  resolveLink,
} from "@/tools/serp/brightdata";
import { SerpProviderError } from "@/tools/serp/types";

const ctx = { query: "erp cost india", country: "IN", language: "en" };
const envelope = (body: unknown, status = 200, headers: Record<string, string> = {}) => ({
  status_code: status,
  headers,
  body: typeof body === "string" ? body : JSON.stringify(body),
});
const fakeResponse = (status: number, json: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(json), { status, headers });

describe("saved fixtures (your real Bright Data responses)", () => {
  const dir = path.resolve("tests/fixtures/serp");
  const files = readdirSync(dir).filter((f) => f.endsWith(".raw.json"));

  it("has at least one fixture", () => {
    expect(files.length).toBeGreaterThan(0);
  });

  for (const file of files) {
    it(`${file} parses, or is a recognised provider error`, () => {
      const raw: unknown = JSON.parse(readFileSync(path.join(dir, file), "utf8"));
      try {
        const res = parseBrightDataRaw(raw, ctx);
        expect(res.organicResults.length).toBeGreaterThan(0);
        for (const r of res.organicResults) {
          expect(r.url).toMatch(/^https?:\/\//);
          expect(r.domain.length).toBeGreaterThan(0);
        }
      } catch (err) {
        // An error fixture (for example the inner 502) must be classified, never crash.
        expect(err).toBeInstanceOf(SerpProviderError);
        expect((err as SerpProviderError).innerStatus).not.toBeNull();
      }
    });
  }
});

describe("parseBrightDataRaw", () => {
  it("unwraps /goto links that embed the real URL and reads the domain from display_link", () => {
    const res = parseBrightDataRaw(
      envelope({
        organic: [{ link: "/goto?url=https%3A%2F%2Fwww.example.com%2Ferp", display_link: "https://www.example.com › erp", title: "T", rank: 1 }],
      }),
      ctx,
    );
    expect(res.organicResults[0]?.url).toBe("https://www.example.com/erp");
    expect(res.organicResults[0]?.domain).toBe("example.com");
  });

  it("keeps a google-hosted redirect, but takes the domain from display_link or source", () => {
    const res = parseBrightDataRaw(
      envelope({
        organic: [
          { link: "https://www.google.com/goto?id=1", display_link: "zoho.com › crm", title: "A" },
          { link: "https://www.google.com/goto?id=2", source: "hubspot.com", title: "B" },
          { link: "https://www.google.com/goto?id=3", source: "Zoho", title: "C" },
        ],
      }),
      ctx,
    );
    expect(res.organicResults.map((r) => r.domain)).toEqual(["zoho.com", "hubspot.com", "unknown"]);
    expect(res.organicResults.map((r) => r.position)).toEqual([1, 2, 3]);
  });

  it("reads related searches (deduplicated), people-also-ask and features", () => {
    const res = parseBrightDataRaw(
      envelope({
        organic: [{ link: "https://a.com/x", title: "A" }],
        related: [{ text: "erp cost" }, "erp cost", { text: "erp price" }],
        people_also_ask: [{ question: "What is ERP?" }],
        top_stories: [{ t: 1 }],
        images: [{ i: 1 }],
        general: { a: 1 },
      }),
      ctx,
    );
    expect(res.relatedSearches).toEqual(["erp cost", "erp price"]);
    expect(res.peopleAlsoAsk).toEqual(["What is ERP?"]);
    expect(res.features.sort()).toEqual(["people_also_ask", "top_stories"]);
  });

  it("accepts a bare body without the outer envelope", () => {
    const res = parseBrightDataRaw({ organic: [{ link: "https://a.com/x", title: "A" }] }, ctx);
    expect(res.organicResults).toHaveLength(1);
  });

  it("returns empty arrays (not an error) when there are no organic results", () => {
    expect(parseBrightDataRaw(envelope({ organic: [] }), ctx).organicResults).toEqual([]);
  });

  it("classifies an inner 502 as transient and keeps the error headers", () => {
    try {
      parseBrightDataRaw(envelope("", 502, { "X-Brd-Error": "boom", "x-brd-error-code": "c1" }), ctx);
      expect.unreachable();
    } catch (err) {
      const e = err as SerpProviderError;
      expect(e).toBeInstanceOf(SerpProviderError);
      expect(e.outcome).toBe("transient");
      expect(e.innerStatus).toBe(502);
      expect(e.errorHeader).toBe("boom");
      expect(e.errorCode).toBe("c1");
    }
  });

  it("classifies inner 403 as blocked and inner 400 as failed", () => {
    expect(() => parseBrightDataRaw(envelope("", 403), ctx)).toThrowError(/inner status 403/);
    expect(classifyStatus(403)).toBe("blocked");
    expect(classifyStatus(400)).toBe("failed");
    expect(classifyStatus(429)).toBe("transient");
  });

  it("fails cleanly on a body that is not JSON", () => {
    expect(() => parseBrightDataRaw(envelope("<html>nope</html>"), ctx)).toThrowError(SerpProviderError);
  });
});

describe("resolveLink and describeLinks", () => {
  it("handles relative, direct and broken links", () => {
    expect(resolveLink("/goto?url=https%3A%2F%2Fa.com%2Fp")).toBe("https://a.com/p");
    expect(resolveLink("https://a.com/p")).toBe("https://a.com/p");
    expect(resolveLink("")).toBe("");
  });

  it("labels each link kind", () => {
    const kinds = describeLinks(
      envelope({
        organic: [
          { link: "/goto?url=https%3A%2F%2Fa.com%2Fp", display_link: "a.com" },
          { link: "https://b.com/p", display_link: "b.com" },
          { link: "https://www.google.com/goto?id=1", display_link: "c.com" },
        ],
      }),
    ).map((l) => l.kind);
    expect(kinds).toEqual(["unwrapped", "direct", "google-redirect"]);
  });
});

describe("BrightDataAdapter", () => {
  const input = { query: "erp cost india", country: "IN", language: "en" };

  it("refuses live calls under Vitest unless ALLOW_LIVE_SERP=1", async () => {
    const adapter = new BrightDataAdapter({ apiKey: "k", zone: "z" });
    await expect(adapter.search(input)).rejects.toThrowError(/blocked under Vitest/);
  });

  it("sends the zone, the google url and brd_json, and parses the answer", async () => {
    let sent: { url: string; body: string; auth: string } | undefined;
    const fetchImpl = (async (url: string, init: RequestInit) => {
      sent = {
        url,
        body: String(init.body),
        auth: new Headers(init.headers).get("authorization") ?? "",
      };
      return fakeResponse(200, envelope({ organic: [{ link: "https://a.com/x", title: "A" }] }));
    }) as unknown as typeof fetch;
    const res = await new BrightDataAdapter({ apiKey: "secret", zone: "nafrok_serp", fetchImpl }).search(input);
    expect(res.organicResults).toHaveLength(1);
    const payload = JSON.parse(sent!.body) as { zone: string; url: string; format: string };
    expect(payload.zone).toBe("nafrok_serp");
    expect(payload.format).toBe("json");
    expect(payload.url).toContain("brd_json=1");
    expect(payload.url).toContain("gl=in");
    expect(sent!.auth).toBe("Bearer secret");
  });

  it("maps outer 401 to blocked and keeps headers; never leaks the key", async () => {
    const fetchImpl = (async () =>
      fakeResponse(401, {}, { "x-brd-error": "bad zone", "x-brd-error-code": "z1" })) as unknown as typeof fetch;
    try {
      await new BrightDataAdapter({ apiKey: "topsecret", zone: "z", fetchImpl }).search(input);
      expect.unreachable();
    } catch (err) {
      const e = err as SerpProviderError;
      expect(e.outcome).toBe("blocked");
      expect(e.outerStatus).toBe(401);
      expect(e.errorHeader).toBe("bad zone");
      expect(e.message).not.toContain("topsecret");
    }
  });

  it("merges the outer status into an inner 502 error", async () => {
    const fetchImpl = (async () => fakeResponse(200, envelope("", 502))) as unknown as typeof fetch;
    try {
      await new BrightDataAdapter({ apiKey: "k", zone: "z", fetchImpl }).search(input);
      expect.unreachable();
    } catch (err) {
      const e = err as SerpProviderError;
      expect(e.outcome).toBe("transient");
      expect(e.outerStatus).toBe(200);
      expect(e.innerStatus).toBe(502);
    }
  });

  it("maps a network failure to transient", async () => {
    const fetchImpl = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    await expect(new BrightDataAdapter({ apiKey: "k", zone: "z", fetchImpl }).search(input)).rejects.toMatchObject({
      outcome: "transient",
    });
  });
});