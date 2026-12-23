import { NextResponse } from "next/server";
import { decodeCursor, encodeCursor, toSummary } from "@/engines/publish/api-shape";
import { makePublishDeps } from "@/lib/publish-deps";
import { requirePublicToken } from "@/lib/public-api";

export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "no-store" };

/** Published posts, newest first. Summaries only; the full post is /api/public/posts/<slug>. */
export async function GET(request: Request) {
  const denied = requirePublicToken(request);
  if (denied) return denied;
  const url = new URL(request.url);
  const deps = await makePublishDeps();
  const { listDefault, listMax } = deps.config.limits.api;
  const asked = url.searchParams.get("limit");
  const limit = asked === null ? listDefault : Number(asked);
  if (!Number.isInteger(limit) || limit < 1 || limit > listMax) return NextResponse.json({ error: "bad_limit", max: listMax }, { status: 400, headers: NO_STORE });
  const cursor = decodeCursor(url.searchParams.get("cursor"));
  if (cursor === "invalid") return NextResponse.json({ error: "bad_cursor" }, { status: 400, headers: NO_STORE });
  const rows = await deps.posts.listLive(deps.config.site.siteId, limit + 1, cursor);
  const page = rows.slice(0, limit);
  const next = rows.length > limit && page.length ? encodeCursor(page[page.length - 1]!) : null;
  return NextResponse.json({ posts: page.map((p) => toSummary(p, deps.config.presentation.utcOffset)), nextCursor: next }, { headers: NO_STORE });
}
