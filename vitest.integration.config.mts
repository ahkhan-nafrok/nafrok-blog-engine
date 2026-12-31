import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

// Dedicated loopback MongoDB only. Never load application credentials.
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    environment: "node",
    include: ["tests/integration/**/*.test.ts"],
    testTimeout: 20000,
    fileParallelism: false,
  },
});
