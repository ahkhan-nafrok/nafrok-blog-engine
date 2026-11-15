"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { loadAuthConfig } from "@/lib/auth/config";
import { clientKey } from "@/lib/auth/credentials";
import { attemptLogin, type LoginResult } from "@/lib/auth/lockout";
import { startAdminSession } from "@/lib/auth/session";
import { getCollections } from "@/lib/db/collections";
import { MongoLoginAttemptStore } from "@/lib/db/auth.repo";
import { coreEnvSchema, readEnv } from "@/lib/env";

/** Public on purpose: this is the only action that does not call requireAdmin(). It never reveals which field was wrong. */
export async function loginAction(formData: FormData): Promise<void> {
  const email = formData.get("email");
  const password = formData.get("password");
  if (typeof email !== "string" || typeof password !== "string" || email.length > 254 || password.length > 256) {
    redirect("/login?e=invalid");
  }

  const cfg = loadAuthConfig();
  const h = await headers();
  const ip = (h.get("x-forwarded-for") ?? "").split(",")[0]?.trim() || h.get("x-real-ip") || "unknown";

  let result: LoginResult | "unavailable";
  try {
    const store = new MongoLoginAttemptStore((await getCollections()).authAttempts, readEnv(coreEnvSchema).SITE_ID);
    result = await attemptLogin({
      input: { email, password },
      expected: cfg ? { email: cfg.email, password: cfg.password } : null,
      clientKey: clientKey(ip, cfg?.secret ?? "unconfigured"),
      store,
      now: new Date(),
    });
  } catch {
    result = "unavailable";
  }

  if (result === "ok") {
    await startAdminSession();
    redirect("/dashboard");
  }
  redirect(`/login?e=${result}`);
}
