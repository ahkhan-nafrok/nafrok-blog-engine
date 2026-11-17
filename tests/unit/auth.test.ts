import { describe, expect, it } from "vitest";
import { checkCredentials, clientKey, safeEqual } from "@/lib/auth/credentials";
import { LOGIN_MAX_FAILURES, LOGIN_WINDOW_MS, attemptLogin } from "@/lib/auth/lockout";
import { SESSION_TTL_SECONDS, newSession, signSession, verifySession } from "@/lib/auth/token";
import { authEnvSchema, readEnv } from "@/lib/env";
import { MemoryLoginAttemptStore } from "../helpers/memory-login-attempt-store";

const SECRET = "s".repeat(40);
const NOW = new Date("2026-11-13T10:00:00Z");
const EXPECTED = { email: "owner@nafrok.com", password: "correct horse battery" };

describe("session token", () => {
  const token = () => signSession(newSession("owner@nafrok.com", NOW), SECRET);

  it("round-trips a genuine token", () => {
    const s = verifySession(token(), SECRET, NOW);
    expect(s?.sub).toBe("admin");
    expect(s?.email).toBe("owner@nafrok.com");
  });

  it("rejects a token signed with another secret", () => {
    expect(verifySession(token(), "x".repeat(40), NOW)).toBeNull();
  });

  it("rejects a tampered payload and a tampered signature", () => {
    const [v, body, sig] = token().split(".") as [string, string, string];
    const forged = Buffer.from(JSON.stringify({ sub: "admin", email: "evil@x.com", iat: 1, exp: 9_999_999_999 })).toString("base64url");
    expect(verifySession(`${v}.${forged}.${sig}`, SECRET, NOW)).toBeNull();
    const flipped = sig.slice(0, -2) + (sig.endsWith("AA") ? "BB" : "AA");
    expect(verifySession(`${v}.${body}.${flipped}`, SECRET, NOW)).toBeNull();
  });

  it("expires after the lifetime, and not before", () => {
    const t = token();
    expect(verifySession(t, SECRET, new Date(NOW.getTime() + (SESSION_TTL_SECONDS - 5) * 1000))).not.toBeNull();
    expect(verifySession(t, SECRET, new Date(NOW.getTime() + (SESSION_TTL_SECONDS + 1) * 1000))).toBeNull();
  });

  it("rejects a token issued in the future and one with an abnormally long life", () => {
    const future = signSession(newSession("owner@nafrok.com", new Date(NOW.getTime() + 3_600_000)), SECRET);
    expect(verifySession(future, SECRET, NOW)).toBeNull();
    const long = signSession(newSession("owner@nafrok.com", NOW, 30 * 86_400), SECRET);
    expect(verifySession(long, SECRET, NOW)).toBeNull();
  });

  it("returns null (never throws) for garbage", () => {
    for (const bad of ["", "abc", "v1..", "v1.a.b", "v2.a.b", "a.b.c.d", "v1." + "x".repeat(5000), "💥"]) {
      expect(verifySession(bad, SECRET, NOW)).toBeNull();
    }
  });
});

describe("credentials", () => {
  it("accepts the right pair, ignoring email case and surrounding spaces", () => {
    expect(checkCredentials({ email: "  Owner@Nafrok.com ", password: EXPECTED.password }, EXPECTED)).toBe(true);
  });
  it("rejects a wrong email, a wrong password, both, and empty input", () => {
    expect(checkCredentials({ email: "other@nafrok.com", password: EXPECTED.password }, EXPECTED)).toBe(false);
    expect(checkCredentials({ email: EXPECTED.email, password: "wrong password!" }, EXPECTED)).toBe(false);
    expect(checkCredentials({ email: "x", password: "y" }, EXPECTED)).toBe(false);
    expect(checkCredentials({ email: "", password: "" }, EXPECTED)).toBe(false);
  });
  it("the password is case-sensitive", () => {
    expect(checkCredentials({ email: EXPECTED.email, password: EXPECTED.password.toUpperCase() }, EXPECTED)).toBe(false);
  });
  it("safeEqual handles different lengths without throwing", () => {
    expect(safeEqual("a", "abcdef")).toBe(false);
    expect(safeEqual("same", "same")).toBe(true);
  });
  it("clientKey is stable, secret-dependent and never contains the address", () => {
    const k = clientKey("203.0.113.9", SECRET);
    expect(k).toBe(clientKey("203.0.113.9", SECRET));
    expect(k).not.toBe(clientKey("203.0.113.10", SECRET));
    expect(k).not.toBe(clientKey("203.0.113.9", "y".repeat(40)));
    expect(k).not.toContain("203");
    expect(k).toHaveLength(32);
  });
});

describe("login lockout", () => {
  const bad = { email: EXPECTED.email, password: "not the password" };
  const good = { email: EXPECTED.email, password: EXPECTED.password };
  const run = (store: MemoryLoginAttemptStore, input: typeof good, at: Date, key = "k1", expected: typeof EXPECTED | null = EXPECTED) =>
    attemptLogin({ input, expected, clientKey: key, store, now: at });

  it("is closed when the admin identity is not configured", async () => {
    expect(await run(new MemoryLoginAttemptStore(), good, NOW, "k1", null)).toBe("not_configured");
  });

  it("logs in with the right password and records nothing", async () => {
    const store = new MemoryLoginAttemptStore();
    expect(await run(store, good, NOW)).toBe("ok");
    expect(store.rows).toHaveLength(0);
  });

  it("locks the client after the allowed failures, even for the right password", async () => {
    const store = new MemoryLoginAttemptStore();
    for (let i = 0; i < LOGIN_MAX_FAILURES; i++) expect(await run(store, bad, NOW)).toBe("invalid");
    expect(await run(store, good, NOW)).toBe("locked");
    expect(await run(store, bad, NOW)).toBe("locked");
    expect(store.rows).toHaveLength(LOGIN_MAX_FAILURES);
  });

  it("another client is not affected by the lock", async () => {
    const store = new MemoryLoginAttemptStore();
    for (let i = 0; i < LOGIN_MAX_FAILURES; i++) await run(store, bad, NOW, "attacker");
    expect(await run(store, good, NOW, "owner")).toBe("ok");
  });

  it("unlocks once the failures leave the window", async () => {
    const store = new MemoryLoginAttemptStore();
    for (let i = 0; i < LOGIN_MAX_FAILURES; i++) await run(store, bad, NOW);
    expect(await run(store, good, new Date(NOW.getTime() + LOGIN_WINDOW_MS - 1000))).toBe("locked");
    expect(await run(store, good, new Date(NOW.getTime() + LOGIN_WINDOW_MS + 1000))).toBe("ok");
  });

  it("a successful login clears earlier failures", async () => {
    const store = new MemoryLoginAttemptStore();
    for (let i = 0; i < LOGIN_MAX_FAILURES - 1; i++) await run(store, bad, NOW);
    expect(await run(store, good, NOW)).toBe("ok");
    expect(store.rows).toHaveLength(0);
  });

  it("fails closed when the store breaks (no silent bypass of the lockout)", async () => {
    const broken = { countFailures: async () => { throw new Error("db down"); }, recordFailure: async () => {}, clearFailures: async () => {} };
    await expect(attemptLogin({ input: good, expected: EXPECTED, clientKey: "k", store: broken, now: NOW })).rejects.toThrow("db down");
  });
});

describe("auth environment", () => {
  const ok = { ADMIN_EMAIL: "owner@nafrok.com", ADMIN_PASSWORD: "a-long-enough-pass", AUTH_SECRET: "z".repeat(32) };
  it("accepts a valid identity", () => {
    expect(readEnv(authEnvSchema, ok).ADMIN_EMAIL).toBe("owner@nafrok.com");
  });
  it("rejects a short password, a short secret, a bad email, and names the variable but never the value", () => {
    for (const [k, v] of [["ADMIN_PASSWORD", "short"], ["AUTH_SECRET", "z".repeat(31)], ["ADMIN_EMAIL", "not-an-email"]] as const) {
      let message = "";
      try {
        readEnv(authEnvSchema, { ...ok, [k]: v });
      } catch (e) {
        message = (e as Error).message;
      }
      expect(message, k).toContain(k);
      expect(message, k).not.toContain(v === "short" ? "short" : v);
    }
  });
  it("rejects missing variables", () => {
    expect(() => readEnv(authEnvSchema, {})).toThrow();
  });
});
