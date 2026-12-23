import { notifyEnvSchema, readEnv, type EnvSource } from "./env";

export type PostChange = { slug: string; canonicalUrl: string; kind: "published" | "unpublished" };
export type NotifyResult = { revalidate: "sent" | "skipped"; indexNow: "sent" | "skipped" };

/**
 * After a publish or a take-down: (1) ask nafrok.com to refresh its pages, (2) tell Bing via IndexNow. Both optional.
 * Throws on a failed request so Inngest retries; publishing itself has already succeeded and never depends on this.
 * IndexNow reaches Bing and a few other engines, NOT Google (for Google, rely on the sitemap and Search Console).
 */
export async function notifyPostChanged(a: { change: PostChange; baseUrl: string; blogPath: string; env?: EnvSource; fetchImpl?: typeof fetch }): Promise<NotifyResult> {
  const env = readEnv(notifyEnvSchema, a.env ?? process.env);
  const f = a.fetchImpl ?? fetch;
  const result: NotifyResult = { revalidate: "skipped", indexNow: "skipped" };

  if (env.SITE_REVALIDATE_URL && env.REVALIDATE_SECRET) {
    const res = await f(env.SITE_REVALIDATE_URL, {
      method: "POST",
      headers: { "content-type": "application/json", "x-revalidate-secret": env.REVALIDATE_SECRET },
      body: JSON.stringify({ paths: [a.blogPath, `${a.blogPath}/${a.change.slug}`], sitemap: true }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`site revalidate answered HTTP ${res.status}`);
    result.revalidate = "sent";
  }

  if (env.INDEXNOW_KEY) {
    const host = new URL(a.baseUrl).host;
    const res = await f("https://api.indexnow.org/indexnow", {
      method: "POST",
      headers: { "content-type": "application/json; charset=utf-8" },
      body: JSON.stringify({ host, key: env.INDEXNOW_KEY, keyLocation: `${a.baseUrl.replace(/\/+$/, "")}/${env.INDEXNOW_KEY}.txt`, urlList: [a.change.canonicalUrl] }),
      signal: AbortSignal.timeout(10_000),
    });
    // 200 and 202 are success; 429 and 5xx are worth retrying; other 4xx mean the key file is missing: retrying will not help.
    if (res.status >= 500 || res.status === 429) throw new Error(`IndexNow answered HTTP ${res.status}`);
    result.indexNow = res.ok ? "sent" : "skipped";
  }
  return result;
}
