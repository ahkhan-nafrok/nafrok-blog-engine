import { NextResponse } from "next/server";
import { buildSitemap } from "@/engines/publish/feed";
import { makePublishDeps } from "@/lib/publish-deps";
import { requirePublicToken } from "@/lib/public-api";

export const dynamic = "force-dynamic";

/** The blog's entries for the site's sitemap.xml: the index page and every live post with its last change. */
export async function GET(request: Request) {
  const denied = requirePublicToken(request);
  if (denied) return denied;
  const deps = await makePublishDeps();
  const posts = await deps.posts.listAllLive(deps.config.site.siteId, 5000);
  return NextResponse.json(buildSitemap(deps.config, posts), { headers: { "Cache-Control": "no-store" } });
}
