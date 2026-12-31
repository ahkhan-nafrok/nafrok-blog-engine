import { z } from "zod";

/** Treat empty strings (from a copied .env.example) as "not set". */
const optionalString = z.preprocess((v) => (v === "" ? undefined : v), z.string().optional());
const requiredString = (min = 1) => z.string().min(min);

export const coreEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  SITE_ID: z
    .string()
    .regex(/^[a-z0-9-]+$/)
    .default("nafrok"),
});

export const azureEnvSchema = z.object({
  /** Azure OpenAI v1 endpoint, e.g. https://<resource>.openai.azure.com/openai/v1/ */
  AZURE_OPENAI_ENDPOINT: z
    .url()
    .refine(
      (u) => /\/openai\/v1\/?$/.test(u),
      "must end with /openai/v1/ (the Azure OpenAI v1 endpoint)",
    ),
  AZURE_OPENAI_API_KEY: requiredString(20),
  /** Deployment names exactly as shown in the Foundry portal. */
  MODEL_WRITER: requiredString(),
  MODEL_LIGHT: requiredString(),
});

export const mongoEnvSchema = z.object({
  MONGODB_URI: z
    .string()
    .regex(/^mongodb(\+srv)?:\/\//, "must start with mongodb:// or mongodb+srv://"),
  MONGODB_DB: requiredString(),
  NODE_ENV: z.string().optional(),
  VERCEL_ENV: z.string().optional(),
}).superRefine((env, ctx) => {
  // Preview builds also use NODE_ENV=production. Never infer safety from a "test" substring.
  const production = env.VERCEL_ENV ? env.VERCEL_ENV === "production" : env.NODE_ENV === "production";
  if (!production && !(env.VERCEL_ENV === "preview" ? /_preview$/i : /_dev$/i).test(env.MONGODB_DB)) {
    ctx.addIssue({ code: "custom", path: ["MONGODB_DB"], message: "Use a separate _dev database locally and a _preview database in Vercel Preview." });
  }
  if (production && /_(dev|preview)$/i.test(env.MONGODB_DB)) {
    ctx.addIssue({ code: "custom", path: ["MONGODB_DB"], message: "A production deployment cannot use a development or preview database." });
  }
});

export const inngestEnvSchema = z.object({
  INNGEST_EVENT_KEY: optionalString,
  INNGEST_SIGNING_KEY: optionalString,
});

export const serpEnvSchema = z.object({
  SERP_PROVIDER: z.preprocess((v) => (v === "" ? undefined : v), z.string().default("none")),
  SERP_API_KEY: optionalString,
  /** Bright Data zone name. Only used when SERP_PROVIDER=brightdata. */
  SERP_ZONE: z.preprocess((v) => (v === "" ? undefined : v), z.string().default("nafrok_serp")),
});

/** Only used to SEED runtime settings on the first `npm run db:init`. After that the database wins. */
export const capSeedEnvSchema = z.object({
  MONTHLY_SPEND_CAP_USD: z.preprocess(
    (v) => (v === "" ? undefined : v),
    z.coerce.number().positive().optional(),
  ),
  WEEKLY_SERP_CALL_CAP: z.preprocess(
    (v) => (v === "" ? undefined : v),
    z.coerce.number().int().positive().optional(),
  ),
});

/**
 * The single admin identity for the dashboard (all engines). Values live only in the environment (Vercel + .env.local).
 * If any is missing or too short, login is CLOSED (fail closed); nothing else in the engine is affected.
 */
export const authEnvSchema = z.object({
  ADMIN_EMAIL: z.email(),
  /** At least 12 characters. A long random passphrase is best; it is compared in constant time. */
  ADMIN_PASSWORD: z.string().min(12),
  /** Signs the session cookie. 32+ random characters. Changing it logs everyone out. */
  AUTH_SECRET: z.string().min(32),
});

/** Engine 4: image hosting. The secret never leaves the server. */
export const cloudinaryEnvSchema = z.object({
  CLOUDINARY_CLOUD_NAME: z.string().regex(/^[A-Za-z0-9_-]{2,60}$/, "the cloud name shown in the Cloudinary dashboard"),
  CLOUDINARY_API_KEY: z.string().regex(/^\d{8,20}$/, "digits only"),
  CLOUDINARY_API_SECRET: z.string().min(16),
});

/** Engine 4: the token nafrok.com sends to read published posts. Without it every public route answers 503 (fail closed). */
export const publicApiEnvSchema = z.object({ PUBLIC_READ_TOKEN: z.string().min(32, "at least 32 random characters") });

/** Engine 4: optional "tell the world" hooks. Each pair is all-or-nothing. */
export const notifyEnvSchema = z
  .object({
    SITE_REVALIDATE_URL: optionalString.pipe(z.url({ protocol: /^https$/ }).optional()),
    REVALIDATE_SECRET: optionalString.pipe(z.string().min(16).optional()),
    INDEXNOW_KEY: optionalString.pipe(z.string().regex(/^[A-Za-z0-9-]{8,128}$/, "8 to 128 letters, digits or dashes").optional()),
  })
  .refine((e) => !!e.SITE_REVALIDATE_URL === !!e.REVALIDATE_SECRET, "SITE_REVALIDATE_URL and REVALIDATE_SECRET must be set together");

export type EnvSource = Record<string, string | undefined>;

export class EnvError extends Error {
  constructor(public readonly problems: string[]) {
    super(`Invalid environment: ${problems.join("; ")}`);
    this.name = "EnvError";
  }
}

/** Parse a group of variables. Errors name the variable and the rule, NEVER the value. */
export function readEnv<S extends z.ZodType>(
  schema: S,
  source: EnvSource = process.env,
): z.infer<S> {
  const result = schema.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues.map(
      (i) => `${i.path.join(".") || "(root)"}: ${i.message}`,
    );
    throw new EnvError(problems);
  }
  return result.data;
}

/** Production-only requirement: Inngest keys must exist when deployed. */
export function assertInngestKeysInProduction(source: EnvSource = process.env): void {
  const core = readEnv(coreEnvSchema, source);
  if (core.NODE_ENV !== "production") return;
  const ing = readEnv(inngestEnvSchema, source);
  const missing = (["INNGEST_EVENT_KEY", "INNGEST_SIGNING_KEY"] as const).filter((k) => !ing[k]);
  if (missing.length) throw new EnvError(missing.map((k) => `${k}: required in production`));
}

