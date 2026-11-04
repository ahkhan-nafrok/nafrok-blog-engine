import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

// Unit tests only: no network, no database, no cost.
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: { environment: "node", include: ["tests/unit/**/*.test.ts"] },
});
