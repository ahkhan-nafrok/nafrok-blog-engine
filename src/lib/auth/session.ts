import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { loadAuthConfig } from "./config";
import { safeEqual } from "./credentials";
import { SESSION_TTL_SECONDS, newSession, signSession, verifySession, type SessionPayload } from "./token";

export const SESSION_COOKIE = "nafrok_admin_session";

/** The signed-in admin, or null. Verifies signature, expiry and that the session is for the CURRENT admin email. */
export async function getAdminSession(): Promise<SessionPayload | null> {
  const cfg = loadAuthConfig();
  if (!cfg) return null;
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const session = verifySession(token, cfg.secret);
  if (!session) return null;
  return safeEqual(session.email, cfg.email.trim().toLowerCase()) ? session : null;
}

/**
 * THE guard for the whole admin area, shared by every engine's screens and actions.
 * Call it at the top of every page, route handler and server action under the admin area: a layout alone is not
 * enough (layouts are not re-run on every navigation) and a server action is a public POST endpoint.
 * tests/unit/admin-guard.test.ts fails the build when a file forgets it.
 */
export async function requireAdmin(): Promise<SessionPayload> {
  const session = await getAdminSession();
  if (!session) redirect("/login");
  return session;
}

export async function startAdminSession(): Promise<void> {
  const cfg = loadAuthConfig();
  if (!cfg) throw new Error("admin login is not configured");
  const token = signSession(newSession(cfg.email.trim().toLowerCase(), new Date()), cfg.secret);
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
}

export async function endAdminSession(): Promise<void> {
  (await cookies()).delete(SESSION_COOKIE);
}
