import { authEnvSchema, readEnv } from "@/lib/env";

export type AuthConfig = { email: string; password: string; secret: string };

/**
 * The admin identity from the environment, or null when it is missing or invalid.
 * Null means "login is closed": nobody gets in until ADMIN_EMAIL, ADMIN_PASSWORD (12+ characters) and
 * AUTH_SECRET (32+ characters) are set. Values are never logged.
 */
export function loadAuthConfig(): AuthConfig | null {
  try {
    const env = readEnv(authEnvSchema);
    return { email: env.ADMIN_EMAIL, password: env.ADMIN_PASSWORD, secret: env.AUTH_SECRET };
  } catch {
    return null;
  }
}
