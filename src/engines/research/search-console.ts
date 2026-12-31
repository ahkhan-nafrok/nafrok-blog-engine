import { z } from "zod";

// Google labels dates in Pacific time. Use date-only arithmetic to avoid DST.
// At the Sunday IST trigger, Wednesday PT has had over 60 hours to settle.
export function reportWindow(at: Date) {
  const sunday = new Date(at.getTime() + 330 * 60_000);
  sunday.setUTCDate(sunday.getUTCDate() - sunday.getUTCDay());
  const day = (offset: number) =>
    new Date(sunday.getTime() - offset * 86400000).toISOString().slice(0, 10);
  return { startDate: day(10), endDate: day(4) };
}

export const property = "sc-domain:nafrok.com";
export function integrationEnabled(env = process.env) {
  return env.GSC_ENABLED === "true" && env.VERCEL_ENV === "production";
}

const metrics = z.object({
  clicks: z.number().nonnegative(),
  impressions: z.number().nonnegative(),
  ctr: z.number().min(0).max(1),
  position: z.number().nonnegative(),
});
const row = metrics.extend({ keys: z.array(z.string().max(2048)).optional() });
export type Report = {
  totals: z.infer<typeof metrics> | null;
  pages: z.infer<typeof row>[];
  queries: z.infer<typeof row>[];
  pageQueries: z.infer<typeof row>[];
};

// Only return controlled errors to Inngest. Never put raw responses, keys,
// search terms or access tokens into durable step results or exceptions.
async function post(url: string, body: object, stage: string, token?: string): Promise<unknown> {
  const response = await fetch(url, {
    method: "POST",
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(12000),
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    body: JSON.stringify(body),
  }).catch(() => {
    throw new Error(stage + " request failed");
  });
  if (!response.ok) throw new Error(stage + " HTTP " + response.status);
  return response.json().catch(() => {
    throw new Error(stage + " invalid JSON");
  });
}

export async function fetchReport(
  token: string,
  window: ReturnType<typeof reportWindow>,
): Promise<Report> {
  const url =
    "https://www.googleapis.com/webmasters/v3/sites/" +
    encodeURIComponent(property) +
    "/searchAnalytics/query";
  async function query(dimensions: string[], rowLimit: number) {
    const raw = await post(
      url,
      { ...window, type: "web", dataState: "final", dimensions, rowLimit },
      "Search Console",
      token,
    );
    const parsed = z
      .object({
        rows: z.array(row).max(rowLimit).optional(),
        responseAggregationType: z.string().optional(),
      })
      .safeParse(raw);
    if (!parsed.success || (!parsed.data.rows && !parsed.data.responseAggregationType))
      throw new Error("Invalid Search Console response");
    const rows = parsed.data.rows ?? [];
    if (rows.some((r) => (r.keys?.length ?? 0) !== dimensions.length))
      throw new Error("Unexpected Search Console dimensions");
    return rows;
  }
  // Query-level results can omit anonymized searches. Fetch property totals independently.
  const [total] = await query([], 1);
  if (!total) return { totals: null, pages: [], queries: [], pageQueries: [] };
  const pages = await query(["page"], 250);
  const queries = await query(["query"], 500);
  const pageQueries = await query(["page", "query"], 500);
  return { totals: metrics.parse(total), pages, queries, pageQueries };
}
