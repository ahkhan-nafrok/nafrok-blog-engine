import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/session";
import { integrationEnabled } from "@/engines/research/search-console";
import { begin, connect, googleConfig, verifyChallenge } from "@/lib/gsc-oauth";
import { getDb } from "@/lib/db/client";
import { coreEnvSchema, readEnv } from "@/lib/env";

const name = "__Host-gsc-challenge";
const options = { httpOnly: true, secure: true, sameSite: "lax" as const, path: "/" };
const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };

export async function POST(request: NextRequest) {
  const admin = await requireAdmin();
  const config = googleConfig();
  if (!integrationEnabled() || !config) return new NextResponse(null, { status: 404 });
  const origin = new URL(config.redirect).origin;
  if (request.nextUrl.origin !== origin)
    return new NextResponse(
      "Open the admin dashboard on the production domain configured in GSC_REDIRECT_URI.",
      { status: 403 },
    );
  // The dashboard's no-referrer policy can serialize a form POST's Origin as
  // "null". Only accept that case with browser-confirmed same-origin metadata.
  const source = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  const privateForm = source === "null" && site === "same-origin";
  if ((site !== null && site !== "same-origin") || (source !== origin && !privateForm))
    return new NextResponse("Start the Google connection from the signed-in dashboard.", {
      status: 403,
    });
  const result = begin(config, admin.email + ":" + admin.iat);
  const response = NextResponse.redirect(result.url, { status: 303, headers });
  response.cookies.set(name, result.cookie, { ...options, maxAge: 600 });
  return response;
}

export async function GET(request: NextRequest) {
  const admin = await requireAdmin();
  const config = googleConfig();
  if (
    !integrationEnabled() ||
    !config ||
    request.nextUrl.origin !== new URL(config.redirect).origin
  )
    return new NextResponse(null, { status: 404 });
  const params = request.nextUrl.searchParams;
  const verifier = verifyChallenge(
    config,
    admin.email + ":" + admin.iat,
    request.cookies.get(name)?.value ?? "",
    params.get("state"),
  );
  const code = params.get("code");
  let result = "expired";
  if (verifier && params.has("error")) result = "denied";
  else if (verifier && code) {
    try {
      result = await connect(await getDb(), readEnv(coreEnvSchema).SITE_ID, config, code, verifier);
    } catch {
      result = "failed";
    }
  }
  const response = NextResponse.redirect(new URL("/dashboard?gsc=" + result, config.redirect), {
    status: 303,
    headers,
  });
  response.cookies.set(name, "", { ...options, maxAge: 0 });
  return response;
}
