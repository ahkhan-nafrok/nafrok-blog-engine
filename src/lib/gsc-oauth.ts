import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";
import type { Db } from "mongodb";
import { z } from "zod";
import { property } from "@/engines/research/search-console";

export const scope = "https://www.googleapis.com/auth/webmasters.readonly";
export const callbackPath = "/api/gsc/callback";
export function googleConfig(env = process.env) {
  const clientId = env.GSC_CLIENT_ID?.trim();
  const secret = env.GSC_CLIENT_SECRET?.trim();
  const redirect = env.GSC_REDIRECT_URI?.trim();
  if (
    !clientId?.endsWith(".apps.googleusercontent.com") ||
    !secret ||
    secret.length < 16 ||
    !redirect ||
    !URL.canParse(redirect)
  )
    return null;
  const url = new URL(redirect);
  if (url.protocol !== "https:" || redirect !== url.origin + callbackPath) return null;
  return { clientId, secret, redirect };
}
type Config = NonNullable<ReturnType<typeof googleConfig>>;

// Separate keys for the short-lived browser challenge and the stored offline grant.
function key(config: Config, context: string) {
  return Buffer.from(hkdfSync("sha256", config.secret, config.clientId, "nafrok/gsc/v1/" + context, 32));
}
function seal(config: Config, context: string, value: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(config, context), iv);
  const body = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url");
}
function open(config: Config, context: string, value: string) {
  const raw = Buffer.from(value, "base64url");
  const decipher = createDecipheriv("aes-256-gcm", key(config, context), raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
}
export function begin(config: Config, session: string) {
  const state = randomBytes(32).toString("base64url");
  const verifier = randomBytes(48).toString("base64url");
  const cookie = seal(
    config,
    "challenge/" + session,
    JSON.stringify({ state, verifier, expires: Date.now() + 600000 }),
  );
  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirect,
    response_type: "code",
    scope,
    access_type: "offline",
    prompt: "consent select_account",
    state,
    code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
  });
  return { cookie, url: "https://accounts.google.com/o/oauth2/v2/auth?" + params };
}
export function verifyChallenge(
  config: Config,
  session: string,
  cookie: string,
  state: string | null,
): string | null {
  try {
    const data = JSON.parse(open(config, "challenge/" + session, cookie));
    return state && state === data.state && data.expires > Date.now() ? data.verifier : null;
  } catch {
    return null;
  }
}

async function exchange(config: Config, params: Record<string, string>) {
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(12000),
    body: new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.secret,
      ...params,
    }),
  }).catch(() => {
    throw new Error("Google OAuth unavailable");
  });
  if (!response.ok)
    throw new Error(
      "Google OAuth HTTP " + response.status + ". Check credentials or reconnect in Dashboard.",
    );
  const parsed = z
    .object({
      access_token: z.string().min(1),
      refresh_token: z.string().min(1).optional(),
      scope: z.string().optional(),
    })
    .safeParse(await response.json().catch(() => null));
  if (!parsed.success || (parsed.data.scope !== undefined && parsed.data.scope !== scope))
    throw new Error("Unexpected Google OAuth grant");
  return parsed.data;
}

type Grant = { _id: string; encrypted: string; connectedAt: Date };
const grants = (db: Db) => db.collection<Grant>("searchConsoleGrants");
const id = (siteId: string) => siteId + ":" + property;
export async function connect(
  db: Db,
  siteId: string,
  config: Config,
  code: string,
  verifier: string,
) {
  const token = await exchange(config, {
    code,
    code_verifier: verifier,
    redirect_uri: config.redirect,
    grant_type: "authorization_code",
  });
  if (!token.refresh_token || token.scope !== scope) return "consent";
  const response = await fetch(
    "https://www.googleapis.com/webmasters/v3/sites/" + encodeURIComponent(property),
    {
      headers: { Authorization: "Bearer " + token.access_token },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(12000),
    },
  );
  if (!response.ok)
    return response.status === 403 || response.status === 404 ? "property" : "failed";
  const access = z
    .object({
      siteUrl: z.literal(property),
      permissionLevel: z.enum(["siteOwner", "siteFullUser", "siteRestrictedUser"]),
    })
    .safeParse(await response.json());
  if (!access.success) return "property";
  const _id = id(siteId);
  await grants(db).updateOne(
    { _id },
    {
      $set: {
        encrypted: seal(config, "grant/" + _id, token.refresh_token),
        connectedAt: new Date(),
      },
    },
    { upsert: true },
  );
  return "connected";
}
export async function accessToken(db: Db, siteId: string, config: Config) {
  const _id = id(siteId);
  const grant = await grants(db).findOne({ _id });
  if (!grant) throw new Error("Connect Google Search Console in Dashboard");
  let refresh: string;
  try {
    refresh = open(config, "grant/" + _id, grant.encrypted);
  } catch {
    throw new Error("Reconnect Google Search Console in Dashboard");
  }
  const token = await exchange(config, { grant_type: "refresh_token", refresh_token: refresh });
  if (token.refresh_token && token.refresh_token !== refresh) {
    await grants(db).updateOne(
      { _id, encrypted: grant.encrypted },
      { $set: { encrypted: seal(config, "grant/" + _id, token.refresh_token) } },
    );
  }
  return token.access_token;
}
export async function connectionDate(db: Db, siteId: string) {
  return (
    await grants(db).findOne(
      { _id: id(siteId) },
      { projection: { connectedAt: 1 }, maxTimeMS: 1500 },
    )
  )?.connectedAt;
}
