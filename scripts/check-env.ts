// Prints which variables are valid or missing. NEVER prints values.
import {
  authEnvSchema,
  azureEnvSchema,
  cloudinaryEnvSchema,
  capSeedEnvSchema,
  coreEnvSchema,
  EnvError,
  inngestEnvSchema,
  mongoEnvSchema,
  notifyEnvSchema,
  publicApiEnvSchema,
  readEnv,
  serpEnvSchema,
} from "../src/lib/env";

const groups = {
  core: coreEnvSchema,
  azure: azureEnvSchema,
  auth: authEnvSchema,
  mongo: mongoEnvSchema,
  inngest: inngestEnvSchema,
  serp: serpEnvSchema,
  capSeed: capSeedEnvSchema,
  cloudinary: cloudinaryEnvSchema,
  publicApi: publicApiEnvSchema,
  notify: notifyEnvSchema,
} as const;

let failed = false;
for (const [name, schema] of Object.entries(groups)) {
  try {
    readEnv(schema);
    console.log(`OK    ${name}`);
  } catch (e) {
    if (e instanceof EnvError) {
      // auth is only needed by the dashboard (Vercel); without it login stays closed, scripts still work.
      const optionalGroup = name === "inngest" || name === "serp" || name === "capSeed" || name === "auth" || name === "cloudinary" || name === "publicApi" || name === "notify";
      console.log(`${optionalGroup ? "WARN" : "FAIL"}  ${name}`);
      for (const p of e.problems) console.log(`        - ${p}`);
      if (!optionalGroup) failed = true;
    } else throw e;
  }
}

// The pipeline builds the SERP adapter at the start of every step, so a wrong provider or a missing key
// fails the WHOLE run, not only the search steps. Treat it as a failure here.
try {
  const serp = readEnv(serpEnvSchema);
  if (serp.SERP_PROVIDER !== "brightdata") {
    console.log(`FAIL  serp: SERP_PROVIDER must be "brightdata" (found "${serp.SERP_PROVIDER}"); every pipeline step would fail`);
    failed = true;
  } else if (!serp.SERP_API_KEY) {
    console.log("FAIL  serp: SERP_API_KEY is empty while SERP_PROVIDER=brightdata");
    failed = true;
  }
} catch {
  /* already reported above */
}
process.exit(failed ? 1 : 0);
