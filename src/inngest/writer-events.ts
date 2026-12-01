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
