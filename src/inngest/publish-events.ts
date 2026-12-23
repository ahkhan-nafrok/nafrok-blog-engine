import { inngest } from "./client";

/** Engine 4's events, in their own file. Engine 4 listens to nobody else's events: publishing starts only from a person's press or its own sweeper. */
export const EVENT_PUBLISH_REQUESTED = "engine4/publish.requested";
export const EVENT_POST_CHANGED = "engine4/post.changed";

export type PublishRequestedData = { articleId: string; mode: "now" | "scheduled" };
export type PostChangedData = { articleId: string; slug: string; canonicalUrl: string; kind: "published" | "unpublished"; version?: number };

/** For the sweeper: one request per approval and mode per 10-minute window; a later window retries a run that died. */
export function publishRequestedEvent(d: { articleId: string; mode: "now" | "scheduled"; approvalAtMs: number; at: Date }) {
  return { id: `publish-requested:${d.articleId}:${d.approvalAtMs}:${d.mode}:${Math.floor(d.at.getTime() / 600_000)}`, name: EVENT_PUBLISH_REQUESTED, data: { articleId: d.articleId, mode: d.mode } satisfies PublishRequestedData };
}

/** For the "Publish now" button. The time in the id makes each press its own request. */
export async function sendPublishRequested(articleId: string, at: Date): Promise<void> {
  await inngest.send({ id: `publish-requested:${articleId}:manual:${at.getTime()}`, name: EVENT_PUBLISH_REQUESTED, data: { articleId, mode: "now" } satisfies PublishRequestedData });
}

export async function sendPostChanged(d: PostChangedData, at: Date): Promise<void> {
  await inngest.send({ id: `post-changed:${d.articleId}:${d.kind}:${d.version ?? at.getTime()}`, name: EVENT_POST_CHANGED, data: d });
}
