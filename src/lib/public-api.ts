import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { publicApiEnvSchema } from "./env";

const digest = (s: string) => createHash("sha256").update(s).digest();

/** Pure check, so it can be tested without a request. */
export function tokenVerdict(header: string | null, expected: string | undefined): "ok" | "unconfigured" | "denied" {
  if (!expected || !publicApiEnvSchema.safeParse({ PUBLIC_READ_TOKEN: expected }).success) return "unconfigured";
  const m = /^Bearer (.+)$/.exec(header ?? "");
  if (!m) return "denied";
  return timingSafeEqual(digest(m[1]!), digest(expected)) ? "ok" : "denied";
}

/**
 * THE guard for every route under /api/public. Returns a response to send back when the caller is not allowed, or null
 * when it is. Fails closed: with no (or a too short) PUBLIC_READ_TOKEN every route answers 503.
 * tests/unit/admin-guard.test.ts fails the build when a public route forgets it.
 */
export function requirePublicToken(request: Request): NextResponse | null {
  const v = tokenVerdict(request.headers.get("authorization"), process.env.PUBLIC_READ_TOKEN);
  if (v === "ok") return null;
  const headers = { "Cache-Control": "no-store" };
  if (v === "unconfigured") return NextResponse.json({ error: "not_configured" }, { status: 503, headers });
  return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: { ...headers, "WWW-Authenticate": "Bearer" } });
}
