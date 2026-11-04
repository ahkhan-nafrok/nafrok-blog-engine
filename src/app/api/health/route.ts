import { NextResponse } from "next/server";

/** Liveness only. No database, no secrets, no config values. */
export function GET() {
  return NextResponse.json({ ok: true, service: "nafrok-blog-engine" });
}
