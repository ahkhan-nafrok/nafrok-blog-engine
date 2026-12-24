import { describe, expect, it } from "vitest";
import { sameOrigin } from "@/lib/same-origin";

const req = (h: Record<string, string>) => new Request("http://localhost/api/publish/images", { method: "POST", headers: h });

describe("upload same-origin check", () => {
  it("accepts what the browser marks same-origin", () => expect(sameOrigin(req({ "sec-fetch-site": "same-origin" }))).toBe(true));
  it("refuses what the browser marks cross-site", () => expect(sameOrigin(req({ "sec-fetch-site": "cross-site", origin: "http://localhost:3000", host: "localhost:3000" }))).toBe(false));
  it("accepts an Origin that matches the Host", () => expect(sameOrigin(req({ origin: "http://localhost:3000", host: "localhost:3000" }))).toBe(true));
  it("accepts an Origin that matches the first or any forwarded host", () => {
    expect(sameOrigin(req({ origin: "https://app.example.com", host: "internal:3000", "x-forwarded-host": "app.example.com, other" }))).toBe(true);
  });
  it("refuses an Origin that names another host", () => expect(sameOrigin(req({ origin: "https://evil.example", host: "localhost:3000" }))).toBe(false));
  it("refuses a garbled Origin", () => expect(sameOrigin(req({ origin: "null", host: "localhost:3000" }))).toBe(false));
  it("allows a request with no Origin (the Lax session cookie already blocks cross-site posts)", () => expect(sameOrigin(req({ host: "localhost:3000" }))).toBe(true));
});
