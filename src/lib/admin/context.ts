import { getCollections, type Collections } from "@/lib/db/collections";
import { coreEnvSchema, readEnv } from "@/lib/env";

/** Site id and collections for admin pages and actions. Call it inside the request, after requireAdmin(). */
export async function adminContext(): Promise<{ siteId: string; cols: Collections }> {
  return { siteId: readEnv(coreEnvSchema).SITE_ID, cols: await getCollections() };
}
