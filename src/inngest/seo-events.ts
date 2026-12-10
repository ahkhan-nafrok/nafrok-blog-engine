import { inngest } from "./client";

/**
 * Engine 3's events, in their own file. Engine 3 LISTENS to Engine 2's "drafted" announcement by name only: it does not
 * import Engine 2's event file. tests/unit/seo-wiring.test.ts fails if the two names ever differ.
 */
export const ENGINE2_ARTICLE_DRAFTED = "engine2/article.drafted";
export const EVENT_SEO_REQUESTED = "engine3/seo.requested";

export type SeoRequestedData = { articleId: string; revision?: number; salt?: string };

/** One request per article revision per hour from the sweeper: a repeat inside the hour is dropped by Inngest, and a run that died is retried by a later sweep. */
export function seoRequestedEvent(d: { articleId: string; revision: number; at: Date }) {
  return { id: `seo-requested:${d.articleId}:${d.revision}:${Math.floor(d.at.getTime() / 3_600_000)}`, name: EVENT_SEO_REQUESTED, data: { articleId: d.articleId, revision: d.revision } satisfies SeoRequestedData };
}

/** For the "Prepare SEO" / "Try again" buttons (E3-5). The time in the id makes each press its own request. */
export async function sendSeoRequested(articleId: string, at: Date, salt?: string): Promise<void> {
  await inngest.send({ id: `seo-requested:${articleId}:manual:${at.getTime()}`, name: EVENT_SEO_REQUESTED, data: { articleId, ...(salt ? { salt } : {}), manual: true } });
}
