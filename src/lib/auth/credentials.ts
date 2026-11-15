import { createHash, createHmac, timingSafeEqual } from "node:crypto";

const digest = (s: string): Buffer => createHash("sha256").update(s).digest();

/** Constant-time string comparison (compares fixed-length digests, so length is not leaked either). */
export function safeEqual(a: string, b: string): boolean {
  return timingSafeEqual(digest(a), digest(b));
}

export type AdminCredentials = { email: string; password: string };

/**
 * One named admin identity (file 02, section 7). Both fields are always compared, so a wrong email and a wrong
 * password take the same time and give the same answer. The email is case-insensitive.
 */
export function checkCredentials(input: AdminCredentials, expected: AdminCredentials): boolean {
  const emailOk = safeEqual(input.email.trim().toLowerCase(), expected.email.trim().toLowerCase());
  const passwordOk = safeEqual(input.password, expected.password);
  return emailOk && passwordOk;
}

/** A stable, non-reversible key for "this client" (so raw IP addresses are never stored). */
export function clientKey(ip: string, secret: string): string {
  return createHmac("sha256", secret).update(`login-client:${ip}`).digest("hex").slice(0, 32);
}
