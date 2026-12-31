import { afterEach, expect, it, vi } from "vitest";
import { begin, verifyChallenge, scope } from "@/lib/gsc-oauth";
import { createHash } from "node:crypto";
import { NextRequest } from "next/server";
import { GET, POST } from "@/app/api/gsc/callback/route";

const config = {
  clientId: "test.apps.googleusercontent.com",
  secret: "test-secret-test-secret",
  redirect: "https://engine.example/api/gsc/callback",
};
vi.mock("@/lib/auth/session", () => ({
  requireAdmin: async () => ({ email: "test@example.com", iat: 1 }),
}));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
it("requests offline read-only access with a short-lived session-bound PKCE challenge", () => {
  vi.useFakeTimers();
  const { cookie, url } = begin(config, "admin1");
  const params = new URL(url).searchParams;
  expect(params.get("scope")).toBe(scope);
  expect(params.get("access_type")).toBe("offline");
  expect(url).not.toContain(config.secret);
  const state = params.get("state");
  const verifier = verifyChallenge(config, "admin1", cookie, state);
  expect(createHash("sha256").update(verifier!).digest("base64url")).toBe(
    params.get("code_challenge"),
  );
  expect(verifyChallenge(config, "admin2", cookie, state)).toBeNull();
  expect(verifyChallenge(config, "admin1", cookie, "wrong")).toBeNull();
  vi.advanceTimersByTime(601000);
  expect(verifyChallenge(config, "admin1", cookie, state)).toBeNull();
});

it("rejects preview, cross-origin initiation, cancelled consent and invalid callbacks before contacting Google", async () => {
  vi.stubEnv("VERCEL_ENV", "preview");
  vi.stubEnv("GSC_ENABLED", "true");
  vi.stubEnv("GSC_CLIENT_ID", config.clientId);
  vi.stubEnv("GSC_CLIENT_SECRET", config.secret);
  vi.stubEnv("GSC_REDIRECT_URI", config.redirect);
  const mock = vi.fn();
  vi.stubGlobal("fetch", mock);
  const start = (origin: string) =>
    POST(new NextRequest(config.redirect, { method: "POST", headers: { origin } }));
  expect((await start("https://engine.example")).status).toBe(404);
  vi.stubEnv("VERCEL_ENV", "production");
  expect((await start("https://other.example")).status).toBe(403);
  const form = (origin: string, site: string, url = config.redirect) =>
    POST(new NextRequest(url, { method: "POST", headers: { origin, "sec-fetch-site": site } }));
  expect((await form("null", "same-origin")).status).toBe(303);
  expect((await start("null")).status).toBe(403);
  expect((await form("null", "cross-site")).status).toBe(403);
  expect((await form("null", "same-site")).status).toBe(403);
  expect((await form("https://other.example", "same-origin")).status).toBe(403);
  expect((await form("null", "same-origin", "https://other.example/api/gsc/callback")).status).toBe(403);
  const first = await start("https://engine.example");
  const state = new URL(first.headers.get("location")!).searchParams.get("state");
  const cookie = first.cookies.get("__Host-gsc-challenge")!;
  expect(cookie.httpOnly && cookie.secure).toBe(true);
  const callback = (query: string) =>
    GET(
      new NextRequest(config.redirect + "?" + query, {
        headers: { cookie: cookie.name + "=" + cookie.value },
      }),
    );
  expect((await callback("error=access_denied&state=" + state)).headers.get("location")).toContain(
    "gsc=denied",
  );
  expect((await callback("code=private&state=bad")).headers.get("location")).toBe(
    "https://engine.example/dashboard?gsc=expired",
  );
  expect(mock).not.toHaveBeenCalled();
});
