import { Inngest } from "inngest";

/** One Inngest app for the whole engine. State lives in MongoDB; Inngest only executes. */
export const inngest = new Inngest({ id: "nafrok-blog-engine" });
