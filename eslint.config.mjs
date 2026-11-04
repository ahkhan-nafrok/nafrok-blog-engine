import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const vendorSdks = ["openai", "openai/*", "ai", "@ai-sdk/*"];

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([".next/**", "node_modules/**", "next-env.d.ts", "coverage/**"]),

  // Boundary 1: engines and tools are plain TypeScript. No framework, no vendor SDK, no raw driver.
  // They reach models through src/lib/ai and data through src/lib/db (type-only imports are allowed).
  {
    files: ["src/engines/**/*.ts", "src/tools/**/*.ts"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [...vendorSdks],
              message: "Engines and tools must call models through src/lib/ai, never a vendor SDK.",
              allowTypeImports: true,
            },
            {
              group: ["mongodb"],
              message: "Use src/lib/db repositories, not the raw driver.",
              allowTypeImports: true,
            },
            {
              group: ["next", "next/*", "inngest", "inngest/*"],
              message:
                "Engines and tools must not depend on the framework or the workflow runtime. Wrap them in src/inngest/functions.",
            },
            {
              group: ["@/app/*", "@/inngest/*"],
              message: "Engines and tools sit below the app and workflow layers.",
            },
          ],
        },
      ],
    },
  },

  // Boundary 2: the research engine never imports another engine.
  {
    files: ["src/engines/research/**/*.ts"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "@/engines/writer",
                "@/engines/writer/*",
                "@/engines/seo",
                "@/engines/seo/*",
                "@/engines/audit",
                "@/engines/audit/*",
              ],
              message:
                "Engines communicate only through saved records (Topic Packet), never by importing each other.",
            },
            { group: [...vendorSdks], message: "Use src/lib/ai.", allowTypeImports: true },
            { group: ["mongodb"], message: "Use src/lib/db.", allowTypeImports: true },
            {
              group: ["next", "next/*", "inngest", "inngest/*", "@/app/*", "@/inngest/*"],
              message: "Keep engines framework-free.",
            },
          ],
        },
      ],
    },
  },

  // Boundary 3: only src/lib/ai may import a vendor model SDK (scripts may, for smoke tests).
  {
    files: [
      "src/lib/!(ai)/**/*.ts",
      "src/schemas/**/*.ts",
      "src/inngest/**/*.ts",
      "src/app/**/*.{ts,tsx}",
    ],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [...vendorSdks],
              message: "Vendor model SDKs are imported only inside src/lib/ai.",
            },
          ],
        },
      ],
    },
  },
]);
