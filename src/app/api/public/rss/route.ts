import { buildRss } from "@/engines/publish/feed";
import { makePublishDeps } from "@/lib/publish-deps";
import { requirePublicToken } from "@/lib/public-api";

export const dynamic = "force-dynamic";

/** RSS 2.0 of the latest posts. The site serves it at /blog/rss.xml. */
export async function GET(request: Request) {
  const denied = requirePublicToken(request);
  if (denied) return denied;
  const deps = await makePublishDeps();
  const posts = await deps.posts.listLive(deps.config.site.siteId, deps.config.limits.api.rssItems, null);
  return new Response(buildRss(deps.config, posts), { headers: { "Content-Type": "application/rss+xml; charset=utf-8", "Cache-Control": "no-store" } });
}
