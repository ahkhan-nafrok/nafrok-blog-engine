import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

// Integration tests: real Atlas database. MONGODB_DB must contain "test" (the test refuses otherwise).
// Run with: npm run test:db
try {
  process.loadEnvFile(".env.local");
} catch {
  // .env.local missing: the tests will fail with a clear env error
}

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    environment: "node",
    include: ["tests/integration/**/*.test.ts"],
    testTimeout: 20000,
    fileParallelism: false,
  },
});
