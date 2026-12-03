import { inngest } from "./client";

/**
 * Engine 2's events, kept out of Engine 1's events.ts so the two engines never share an event file.
 * The database is the truth; this event only STARTS the function. The event id makes a repeated send of the same
 * request harmless (Inngest drops duplicate ids); "Try again" sends a new id because its timestamp differs.
 */
export const EVENT_ARTICLE_REQUESTED = "engine2/article.requested";

/** Throws when Inngest cannot be reached: callers show the failure, they never hide it. */
export async function sendArticleRequested(articleId: string, at: Date): Promise<void> {
  await inngest.send({ id: `article-requested:${articleId}:${at.getTime()}`, name: EVENT_ARTICLE_REQUESTED, data: { articleId } });
}

/**
 * Announces a finished article ("drafted" or "held"). Engine 2 only states the fact; whoever listens (Engine 3 later)
 * decides what to do. The id is per revision, so a repeated announcement of the same revision is dropped by Inngest.
 * The database stays the truth: the event carries ids, never article text.
 */
export const EVENT_ARTICLE_DRAFTED = "engine2/article.drafted";

export type ArticleDraftedData = { articleId: string; revision: number; status: "drafted" | "held" };

/** Throws when Inngest cannot be reached. A human edit calls it too, so a listener re-checks the new revision. */
export async function sendArticleDrafted(d: ArticleDraftedData): Promise<void> {
  await inngest.send(articleDraftedEvent(d));
}

export function articleDraftedEvent(d: ArticleDraftedData): { id: string; name: string; data: ArticleDraftedData } {
  return { id: `article-drafted:${d.articleId}:${d.revision}`, name: EVENT_ARTICLE_DRAFTED, data: d };
}
