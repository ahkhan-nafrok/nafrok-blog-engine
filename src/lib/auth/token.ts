import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

/** Admin sessions last 8 hours. Changing AUTH_SECRET or ADMIN_EMAIL ends every session at once. */
export const SESSION_TTL_SECONDS = 8 * 60 * 60;
/** Tolerated clock difference when a token claims to be issued "in the future". */
const CLOCK_SKEW_SECONDS = 60;
const VERSION = "v1";

export const SessionPayload = z.object({
  sub: z.literal("admin"),
  email: z.string().min(1),
  iat: z.number().int(),
  exp: z.number().int(),
});
export type SessionPayload = z.infer<typeof SessionPayload>;

const b64u = (b: Buffer | string): string => Buffer.from(b).toString("base64url");
const mac = (data: string, secret: string): Buffer => createHmac("sha256", secret).update(data).digest();

export function newSession(email: string, now: Date, ttlSeconds: number = SESSION_TTL_SECONDS): SessionPayload {
  const iat = Math.floor(now.getTime() / 1000);
  return { sub: "admin", email, iat, exp: iat + ttlSeconds };
}

/** Token = "v1.<base64url payload>.<base64url HMAC-SHA256 over 'v1.<payload>'>". No library, no secrets in the payload. */
export function signSession(payload: SessionPayload, secret: string): string {
  const body = b64u(JSON.stringify(payload));
  return `${VERSION}.${body}.${b64u(mac(`${VERSION}.${body}`, secret))}`;
}

/** Returns the payload for a genuine, unexpired token, otherwise null. Never throws on bad input. */
export function verifySession(token: string, secret: string, now: Date = new Date()): SessionPayload | null {
  if (typeof token !== "string" || token.length > 2048) return null;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== VERSION) return null;
  const [, body, sig] = parts as [string, string, string];

  const expected = mac(`${VERSION}.${body}`, secret);
  let given: Buffer;
  try {
    given = Buffer.from(sig, "base64url");
  } catch {
    return null;
  }
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;

  let parsed: SessionPayload;
  try {
    parsed = SessionPayload.parse(JSON.parse(Buffer.from(body, "base64url").toString("utf8")));
  } catch {
    return null;
  }
  const nowSec = Math.floor(now.getTime() / 1000);
  if (parsed.exp <= nowSec) return null;
  if (parsed.iat > nowSec + CLOCK_SKEW_SECONDS) return null;
  // A token that claims a far longer life than we ever issue is not ours.
  if (parsed.exp - parsed.iat > SESSION_TTL_SECONDS + CLOCK_SKEW_SECONDS) return null;
  return parsed;
}
