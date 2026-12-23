import { NextResponse } from "next/server";
import { SLUG, toFullPost } from "@/engines/publish/api-shape";
import { makePublishDeps } from "@/lib/publish-deps";
import { requirePublicToken } from "@/lib/public-api";

export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "no-store" };

/** One published post, exactly as it was approved. 404 unknown, 410 taken down (the slug is never reused). */
export async function GET(request: Request, ctx: { params: Promise<{ slug: string }> }) {
  const denied = requirePublicToken(request);
  if (denied) return denied;
  const { slug } = await ctx.params;
  if (!SLUG.test(slug) || slug.length > 80) return NextResponse.json({ error: "not_found" }, { status: 404, headers: NO_STORE });
  const deps = await makePublishDeps();
  const siteId = deps.config.site.siteId;
  const post = await deps.posts.getBySlug(siteId, slug);
  if (!post) return NextResponse.json({ error: "not_found" }, { status: 404, headers: NO_STORE });
  if (post.state === "gone") return NextResponse.json({ error: "gone" }, { status: 410, headers: NO_STORE });
  const snapshot = await deps.snapshots.get(siteId, post.snapshotId);
  if (!snapshot) {
    console.error("publish api: live post without a snapshot", post.snapshotId);
    return NextResponse.json({ error: "unavailable" }, { status: 503, headers: NO_STORE });
  }
  return NextResponse.json(toFullPost(snapshot), { headers: NO_STORE });
}
