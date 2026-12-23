// Confirms the three Cloudinary variables work (Cloudinary's ping). Prints no key and no secret.
import { CloudinaryClient } from "../src/lib/cloudinary";
import { cloudinaryEnvSchema, EnvError, readEnv } from "../src/lib/env";

try {
  const e = readEnv(cloudinaryEnvSchema);
  const status = await new CloudinaryClient({ cloudName: e.CLOUDINARY_CLOUD_NAME, apiKey: e.CLOUDINARY_API_KEY, apiSecret: e.CLOUDINARY_API_SECRET }).ping();
  console.log(`Cloudinary accepted the credentials for cloud "${e.CLOUDINARY_CLOUD_NAME}": ${status}`);
} catch (err) {
  if (err instanceof EnvError) console.error("Cloudinary variables are not valid:", err.problems.join("; "));
  else console.error(err instanceof Error ? err.message : "failed");
  process.exit(1);
}
