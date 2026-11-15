import { z } from "zod";
import { SiteId } from "./common";

/** One WRONG login attempt. Successful logins are not stored. A TTL index removes rows after an hour. */
export const LoginAttemptDoc = z.object({
  _id: z.string(),
  siteId: SiteId,
  /** HMAC of the client address (never the address itself). */
  key: z.string().min(1),
  at: z.date(),
});
export type LoginAttemptDoc = z.infer<typeof LoginAttemptDoc>;
