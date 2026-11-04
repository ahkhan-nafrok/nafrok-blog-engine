// Prints which variables are valid or missing. NEVER prints values.
import {
  azureEnvSchema,
  capSeedEnvSchema,
  coreEnvSchema,
  EnvError,
  inngestEnvSchema,
  mongoEnvSchema,
  readEnv,
  serpEnvSchema,
} from "../src/lib/env";

const groups = {
  core: coreEnvSchema,
  azure: azureEnvSchema,
  mongo: mongoEnvSchema,
  inngest: inngestEnvSchema,
  serp: serpEnvSchema,
  capSeed: capSeedEnvSchema,
} as const;

let failed = false;
for (const [name, schema] of Object.entries(groups)) {
  try {
    readEnv(schema);
    console.log(`OK    ${name}`);
  } catch (e) {
    if (e instanceof EnvError) {
      const optionalGroup = name === "inngest" || name === "serp" || name === "capSeed";
      console.log(`${optionalGroup ? "WARN" : "FAIL"}  ${name}`);
      for (const p of e.problems) console.log(`        - ${p}`);
      if (!optionalGroup) failed = true;
    } else throw e;
  }
}
process.exit(failed ? 1 : 0);
