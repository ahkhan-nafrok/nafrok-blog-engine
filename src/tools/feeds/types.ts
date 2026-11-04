import { z } from "zod";

export const FeedItem = z.object({
  title: z.string(),
  link: z.url(),
  publishedAt: z.date().optional(),
});
export const FeedResult = z.object({ source: z.url(), items: z.array(FeedItem) });
export type FeedResult = z.infer<typeof FeedResult>;

/** Titles and dates only. Never store article bodies. */
export interface FeedReader {
  readFeed(url: string): Promise<FeedResult>;
}
