import { checkCredentials, type AdminCredentials } from "./credentials";

/** At most 5 wrong passwords per client in any 15 minutes; after that even the right password is refused. */
export const LOGIN_WINDOW_MS = 15 * 60_000;
export const LOGIN_MAX_FAILURES = 5;

/** Implemented by `MongoLoginAttemptStore` (lib/db) and the in-memory twin used by tests. */
export interface LoginAttemptStore {
  countFailures(key: string, since: Date): Promise<number>;
  recordFailure(key: string, at: Date): Promise<void>;
  clearFailures(key: string): Promise<void>;
}

export type LoginResult = "ok" | "invalid" | "locked" | "not_configured";

/**
 * Pure policy around a store. Fails closed: when the admin identity is not configured nobody can log in, and a store
 * error propagates (the caller shows "unavailable") instead of skipping the lockout.
 */
export async function attemptLogin(args: {
  input: AdminCredentials;
  expected: AdminCredentials | null;
  clientKey: string;
  store: LoginAttemptStore;
  now: Date;
}): Promise<LoginResult> {
  if (!args.expected) return "not_configured";
  const since = new Date(args.now.getTime() - LOGIN_WINDOW_MS);
  if ((await args.store.countFailures(args.clientKey, since)) >= LOGIN_MAX_FAILURES) return "locked";
  if (checkCredentials(args.input, args.expected)) {
    await args.store.clearFailures(args.clientKey);
    return "ok";
  }
  await args.store.recordFailure(args.clientKey, args.now);
  return "invalid";
}
